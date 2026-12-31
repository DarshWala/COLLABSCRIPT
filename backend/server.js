import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import mongoose from "mongoose";
import dns from "dns";
import { createServer } from "http";
import { Server } from "socket.io";
import docRouter from "./routes/docs.js";
import { registerSocketHandlers } from "./socket/index.js";

// dns.setServers(["1.1.1.1", "8.8.8.8"]);
dotenv.config();

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(cors({ origin: process.env.FRONTEND_URL }));
app.use(express.json());
app.use("/api/docs", docRouter);

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;

const httpServer = createServer(app);

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});

const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL,
    methods: ["GET", "POST"],
  },
});

// Hand off all socket logic to the socket layer
registerSocketHandlers(io);

try {
  await mongoose.connect(MONGODB_URI);
  console.log("MongoDB connected ✅");
} catch (err) {
  console.error("Failed to connect to MongoDB:", err);
  process.exit(1);
}

httpServer.listen(PORT, () => {
  console.log(`Server running on Port ${PORT}`);
});
