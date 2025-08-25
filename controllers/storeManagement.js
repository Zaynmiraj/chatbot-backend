const { prisma } = require("../config/db");

const getStoreInfo = async (req, res) => {
  try {
    const store = await prisma.store.findFirst();
    if (store) {
      return res.status(200).json({ message: "store info", store });
    }
    return res.status(400).json({
      message: "store info not found",
      status: false,
    });
  } catch (error) {
    console.log(error);
    return res
      .status(500)
      .json({ message: "something went wrong", status: false });
  }
};

const storeShopInfo = async (req, res) => {
  try {
    //body data destructuring
    const { name } = req.body;
    if (!name) {
      return res
        .status(400)
        .json({ message: "name is required", status: false });
    }
    const store = await prisma.store.create({
      data: {
        name,
      },
    });
    if (store) {
      return res
        .status(200)
        .json({ message: "store created successfully", status: true });
    }
    return res
      .status(400)
      .json({ message: "failed to add store info", status: false });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "something went wrong", status: false });
  }
};

module.exports = { storeShopInfo, getStoreInfo };
