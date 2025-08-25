const express = require("express");
const {
  storeShopInfo,
  getStoreInfo,
} = require("../controllers/storeManagement");
const {
  getAllProducts,
  addProduct,
} = require("../controllers/InventoryController");
const { ChatCompletion, GetHistory } = require("../controllers/ChatController");

const router = express.Router();

router.get("/", (req, res) => {
  res.send("hello world");
});

//defined storemanagement routes
router.route("/store-info").post(storeShopInfo);
router.route("/store-info").get(getStoreInfo);

//defined inventory routes
router.route("/products").get(getAllProducts);
router.route("/products").post(addProduct);

//defined chat routes
router.route("/chat").post(ChatCompletion);
router.route("/chat-history").get(GetHistory);

module.exports = router;
