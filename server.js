const express = require("express");
const app = express();
const dotenv = require("dotenv");
const cors = require("cors");

const routes = require("./routes/routes");
const { db } = require("./config/db");

dotenv.config();

db();

const corsOptions = {
  origin: "http://localhost:3000", // replace with the actual frontend URL
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type"],
};

app.use(cors(corsOptions));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api/v1", routes);

const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log("Server is running on port " + port);
});
