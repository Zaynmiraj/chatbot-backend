//prisma database connection
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const db = async () => {
  try {
    await prisma.$connect();
    console.log("database connected");
  } catch (error) {
    console.log(error);
  }
};

module.exports = { db, prisma };
