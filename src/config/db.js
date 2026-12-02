const mongoose = require("mongoose");

// Register connection monitoring before connecting
mongoose.connection.on("connected", () => {
  console.log("MongoDB connection established");
});

mongoose.connection.on("disconnected", () => {
  console.warn("MongoDB disconnected");
});

mongoose.connection.on("error", (error) => {
  console.error("MongoDB connection error:", error.message);
});

const connectDB = async () => {
  try {
    let mongoURI;

    if (process.env.NODE_ENV === "production") {
      mongoURI = process.env.MONGODB_ATLAS;
    } else {
      mongoURI = process.env.MONGODB_LOCAL;
    }

    if (!mongoURI) {
      throw new Error("MongoDB connection string is missing");
    }

    console.log("Environment:", process.env.NODE_ENV);
    console.log("MongoDB URI exists:", !!mongoURI);

    const conn = await mongoose.connect(mongoURI);

    console.log(
      `MongoDB Connected Successfully: ${conn.connection.host}`
    );

    return conn;
  } catch (error) {
    console.error("MongoDB Connection Failed");
    console.error("Error name:", error.name);
    console.error("Error message:", error.message);

    throw error;
  }
};

module.exports = connectDB;
