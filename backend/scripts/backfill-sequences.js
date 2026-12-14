import dotenv from "dotenv";
import mongoose from "mongoose";
import Doc from "../models/Doc.js";
import Operation from "../models/Operation.js";

dotenv.config();

try {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }

  await mongoose.connect(process.env.MONGODB_URI);

  await Doc.updateMany(
    { nextSequence: { $exists: false } },
    { $set: { nextSequence: 0 } }
  );

  const sequenceMaxima = await Operation.aggregate([
    {
      $group: {
        _id: "$documentId",
        maxSequence: { $max: "$sequence" },
      },
    },
  ]);

  if (sequenceMaxima.length > 0) {
    await Doc.bulkWrite(
      sequenceMaxima.map(({ _id, maxSequence }) => ({
        updateOne: {
          filter: { _id },
          update: { $max: { nextSequence: maxSequence } },
        },
      }))
    );
  }

  console.log(`Backfilled sequence counters for ${sequenceMaxima.length} documents`);
} catch (error) {
  console.error("Could not backfill sequence counters:", error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}