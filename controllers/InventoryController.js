const { prisma } = require("../config/db");

const getAllProducts = async (req, res) => {
  try {
    const products = await prisma.product.findMany();
    return res.status(200).json({ message: "success", products, status: true });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "something went wrong", status: false });
  }
};

const addProduct = async (req, res) => {
  try {
    //destructuring body data
    const { name, price, stock, storeId } = req.body;
    if ((!name || !price || !stock, !storeId)) {
      return res
        .status(400)
        .json({ message: "all fields are required", status: false });
    }
    const product = await prisma.product.create({
      data: {
        name,
        price: parseFloat(price),
        stock: parseInt(stock),
        storeId: parseInt(storeId),
      },
    });
    if (product) {
      return res
        .status(200)
        .json({ message: "product added successfully", status: true });
    }
    return res
      .status(400)
      .json({ message: "failed to add product", status: false });
  } catch (error) {
    console.log(error);
    return res
      .status(500)
      .json({ message: "something went wrong", status: false });
  }
};

module.exports = { getAllProducts, addProduct };
