// src/controllers/ChatController.js (CommonJS)
const { prisma } = require("../config/db");
const { openai } = require("../utils/constant");
const { randomUUID } = require("crypto");
const { OrderMail } = require("../utils/orderConfirm");

/** ---------------- config ---------------- **/
const STORE_ID = 2; // change to your store id
const MAX_CONTEXT = 25; // how many past turns to send to OpenAI
const CURRENCY = "$"; // change to "৳" for BDT, etc.

/** ---------------- helpers ---------------- **/
const toPriceNumber = (v) => Number(v?.toString?.() ?? v ?? 0);
const priceStr = (v) => toPriceNumber(v).toFixed(2);

function summarizeCatalog(items) {
  return items.map((p) => ({
    id: p.id,
    name: p.name,
    price: priceStr(p.price),
    stock: p.stock,
    unit: "pcs",
  }));
}

const bangladesh = {
  name: "Bangladesh",
  currency: "BDT",
  symbol: "৳",
  city: ["Chittagong", "Dhaka", "Khulna", "Rajshahi", "Sylhet", "Barishal"],
};

function findProductByQuery(items, q) {
  const text = (q || "").toLowerCase();
  return items.find((p) => p.name.toLowerCase().includes(text)) || null;
}

async function getOrCreateActiveSession(userKey) {
  let session = await prisma.chatSession.findFirst({
    where: { userKey, status: "active" },
    orderBy: { updatedAt: "desc" },
  });
  if (!session) {
    session = await prisma.chatSession.create({ data: { userKey } });
  }
  return session;
}

async function createOrderTx({ customer, lines, storeId }) {
  // Creates Order + OrderItems; decrements product stock atomically
  return await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        storeId,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerAddress: customer.address,
        status: "pending",
      },
    });

    for (const line of lines) {
      const product = await tx.product.findUnique({
        where: { id: line.productId },
      });
      if (!product || product.stock < line.quantity) {
        throw new Error(`Insufficient stock for product ${line.productId}`);
      }

      // NOTE: product.price is Decimal; OrderItem.price is Float in your schema
      // Convert to number before saving to avoid type issues
      const unitPrice = toPriceNumber(product.price);

      await tx.orderItem.create({
        data: {
          orderId: order.id,
          productId: product.id,
          quantity: line.quantity,
          price: unitPrice,
        },
      });

      await tx.product.update({
        where: { id: product.id },
        data: {
          stock: product.stock - line.quantity,
          sold: (product.sold ?? 0) + line.quantity,
        },
      });
    }
    await OrderMail({
      name: customer.name,
      email: customer.email,
      orderId: order.id,
    });

    return order;
  });
}

/** ---------------- main controller ---------------- **/
const ChatCompletion = async (req, res) => {
  try {
    const { message, conversationId: cidFromClient } = req.body;
    if (!message || typeof message !== "string") {
      return res.status(400).json({ message: "message (string) is required" });
    }

    // Pick a user key to resume sessions automatically (prefer auth id; fallback to IP)
    const userKey =
      req.headers["x-user-key"] || req.user?.id || req.ip || "anonymous";

    // Session auto-resume
    const session = await getOrCreateActiveSession(userKey);
    const conversationId = cidFromClient || session.id;
    const sessionId = session.id;

    // 1) Load available items (ground truth)
    const storeItems = await prisma.product.findMany({
      where: { storeId: STORE_ID, stock: { gt: 0 } },
      select: { id: true, name: true, price: true, stock: true },
      orderBy: { name: "asc" },
    });

    // 2) Load last N messages for THIS conversation
    const history = await prisma.chat.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      take: MAX_CONTEXT,
    });

    const historyAsMessages = history.map((m) => ({
      role: m.sender === "user" ? "user" : "assistant",
      content: m.message,
    }));

    // 3) System content (rules + catalog snapshot)
    const systemContent = {
      role: "system",
      content: `
You are a shop assistant for "Coles Supershop".
Catalog (JSON):
${JSON.stringify(summarizeCatalog(storeItems))}

Rules:
- Only talk about the products in the catalog and store info below.
- Opening hours: Mon–Sun 09:00–18:00.
- If asked for locations, reply with: [{ "name":"Coles Supershop - City Center", "suburb":"Downtown", "phone":"+880-123456789" }]
- For price questions, answer with the exact price from catalog.
- For quantity requests, check stock first.
- If not enough stock: offer the available quantity and ask to adjust.
- For orders: confirm quantity, then ask Name, Address, Phone.
- Always reply as JSON:
  {
    "reply": "natural language reply for the user",
    "action": "greet|list_products|show_price|check_stock|confirm_order|ask_contact|place_order|show_locations|show_hours|smalltalk",
    "productQuery": "optional user product text",
    "productId": "optional numeric id",
    "quantity": "optional integer",
    "customer": {"name":"","address":"","phone":"", "email":""}
  }
If user just opened the chat or says hello, action should be "greet".
If user asks "what products do you have", action should be "list_products".
If user asks price of a product, action "show_price" and include productQuery or productId.
If user wants to buy X pcs, set action "check_stock" with product info + quantity.
If user confirms order and shares contact info, set action "place_order".
      `.trim(),
    };

    // 4) Save USER message
    await prisma.chat.create({
      data: {
        conversationId,
        sessionId,
        message,
        sender: "user",
        receiver: "bot",
      },
    });

    // 5) Call OpenAI (JSON output)
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        systemContent,
        ...historyAsMessages,
        { role: "user", content: message },
      ],
    });

    // 6) Parse model JSON
    let parsed;
    try {
      parsed = JSON.parse(completion.choices?.[0]?.message?.content || "{}");
    } catch {
      parsed = {};
    }

    let {
      reply = "",
      action = "smalltalk",
      productQuery,
      productId,
      quantity,
      customer,
    } = parsed;

    // 7) Server-side logic (authoritative checks)
    let outReply = reply;

    switch (action) {
      case "greet": {
        outReply = `Hi, welcome to Coles Supershop. How may I help you today?`;
        break;
      }

      case "list_products": {
        if (!storeItems.length) {
          outReply = `We’re currently out of stock. Please check back later.`;
          break;
        }
        const list = storeItems
          .map((p) => `• ${p.name} — ${CURRENCY}${priceStr(p.price)}`)
          .join("\n");
        outReply = `Here’s our current catalog:\n${list}\n\nWhat would you like to order?`;
        break;
      }

      case "show_price": {
        const prod =
          (productId && storeItems.find((p) => p.id === Number(productId))) ||
          findProductByQuery(storeItems, productQuery);
        outReply = prod
          ? `${prod.name} is ${CURRENCY}${priceStr(
              prod.price
            )}. How many would you like?`
          : `Sorry, I couldn't find that product. You can ask “What products do you have?”`;
        break;
      }

      case "check_stock": {
        const q = Number(quantity) || 1;
        const prod =
          (productId && storeItems.find((p) => p.id === Number(productId))) ||
          findProductByQuery(storeItems, productQuery);
        if (!prod) {
          outReply = `Sorry, I couldn't find that product. Want me to show the catalog?`;
        } else if (prod.stock >= q) {
          outReply = `Okay, ${q} pcs of ${prod.name}. Would you like to place the order now? (Yes/No)`;
        } else {
          outReply = `Sorry, we only have ${prod.stock} in stock for ${prod.name}. Would you like to adjust the quantity?`;
        }
        break;
      }

      case "confirm_order": {
        // light helper step if your flow uses it
        outReply = `Great! Please provide your Name, Address, Email, and Phone number to proceed with the order.`;
        break;
      }

      case "ask_contact": {
        outReply = `Please provide your Name, Address, and Phone number to proceed.`;
        break;
      }

      case "place_order": {
        const q = Number(quantity) || 1;
        const prod =
          (productId && storeItems.find((p) => p.id === Number(productId))) ||
          findProductByQuery(storeItems, productQuery);

        if (
          !customer?.name ||
          !customer?.address ||
          !customer?.phone ||
          !customer?.email
        ) {
          //defined nearest address finding

          //validation email
          if (!customer?.email === !includes("@")) {
            outReply = `Please enter a valid email address.`;
            break;
          }
          outReply = `Please share your Name, Address, Email and Phone number to place the order.`;
          break;
        }

        if (!prod) {
          outReply = `Sorry, I couldn’t find that product to create the order. Want the catalog?`;
          break;
        }
        if (prod.stock < q) {
          outReply = `Sorry, only ${prod.stock} left for ${prod.name}. Would you like to adjust the quantity?`;
          break;
        }

        let foundCity = false;
        for (const city of bangladesh.city) {
          if (customer?.address?.toLowerCase().includes(city.toLowerCase())) {
            customer.address = city;
            foundCity = true;
            break;
          }
        }
        console.log(foundCity);
        if (!foundCity) {
          outReply =
            `We don't deliver to your address. below are our locations:\n` +
            bangladesh.city.join("\n");
          break;
        }

        try {
          const order = await createOrderTx({
            storeId: STORE_ID,
            customer,
            lines: [{ productId: prod.id, quantity: q }],
          });

          outReply =
            `Order placed! #${order.id}\n` +
            `Customer: ${customer.name}\n` +
            `Item: ${q} x ${prod.name} @ ${CURRENCY}${priceStr(prod.price)}\n` +
            `We’ll contact you shortly. Thank you!`;

          // Optionally close the session after successful order
          await prisma.chatSession.update({
            where: { id: sessionId },
            data: { status: "closed", lastAction: "order_placed" },
          });
        } catch (e) {
          console.error(e);
          outReply = `Sorry, something went wrong while placing the order. Please try again.`;
        }
        break;
      }

      case "show_locations": {
        outReply = `Our locations:\n• Coles Supershop - City Center, Downtown — Phone: +880-123456789`;
        break;
      }

      case "show_hours": {
        outReply = `We’re open Mon–Sun, 09:00–18:00.`;
        break;
      }

      default: {
        if (!outReply) {
          outReply = `How can I help you today? You can ask for our product list, a price, or place an order.`;
        }
      }
    }

    // 8) Save BOT reply
    await prisma.chat.create({
      data: {
        conversationId,
        sessionId,
        message: outReply,
        sender: "bot",
        receiver: "user",
      },
    });

    // 9) Update session bookkeeping (optional state)
    await prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        lastAction: action,
        state: { ...session.state, lastAction: action },
      },
    });

    return res
      .status(200)
      .json({ conversationId, sessionId, message: outReply });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "something went wrong", status: false });
  }
};

/** ---------------- history endpoint (optional) ---------------- **/
const GetHistory = async (req, res) => {
  try {
    const userKey = req.user?.id || req.ip || req.params.sessionId; // Fall back to IP or a guest ID

    // Fetch the active session for the user (if exists)
    let session = await prisma.chatSession.findFirst({
      where: { userKey, status: "active" },
      orderBy: { updatedAt: "desc" },
    });

    // If no active session exists, create a new one
    if (!session) {
      session = await prisma.chatSession.create({
        data: { userKey, status: "active" },
      });
    }

    const sessionId = session.id; // Use the sessionId for conversation tracking

    // Fetch chat messages for the session
    const chats = await prisma.chat.findMany({
      where: { sessionId },
      orderBy: { createdAt: "asc" },
      take: 200, // Limit to 200 messages
    });

    // Return the chat history
    return res.json({
      sessionId, // Include sessionId so frontend can track it
      conversationId: session.id, // Optional: to tie messages back to the session
      messages: chats,
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ message: "Failed to load history" });
  }
};

module.exports = { ChatCompletion, GetHistory };
