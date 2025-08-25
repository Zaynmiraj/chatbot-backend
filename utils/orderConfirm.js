//send mail to user for order confirmation
const nodemailer = require("nodemailer");
const OrderMail = async (data) => {
  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.SMTP_USERNAME,
        pass: process.env.SMTP_PASSWORD,
      },
    });

    const mailOptions = {
      from: "your-email@gmail.com",
      to: `${data?.email}`,
      subject: "Order Confirmation",
      text: "Your order has been placed successfully.",
    };

    transporter.sendMail(mailOptions, (error, info) => {
      if (error) {
        console.log(error);
      } else {
        console.log("Email sent: " + info.response);
      }
    });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "sending mail failed", status: false });
  }
};

module.exports = { OrderMail };
