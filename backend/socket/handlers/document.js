import mongoose from "mongoose";
import Doc from "../../models/Doc.js";
import Operation from "../../models/Operation.js";

const HISTORY_CHUNK_SIZE = 1000;

export function registerDocumentHandlers(socket) {
  socket.on("join-document", async (payload) => {
    const documentId = payload?.documentId;
    console.log(`${socket.id} wants to join document ${documentId}`);

    if (!mongoose.isObjectIdOrHexString(documentId)) {
      socket.emit("join-error", {
        message: "Invalid document ID",
      });
      return;
    }

    try {
      const doc = await Doc.findById(documentId).select("_id");
      if (!doc) {
        socket.emit("join-error", {
          message: "Document not found",
        });
        return;
      }

      const roomName = `document:${documentId}`;
      const currentDocumentId = socket.data.documentId;

      if (currentDocumentId && String(currentDocumentId) === String(documentId)) {
        socket.emit("joined-document", { documentId });
        return;
      }

      const oldRoomName =
        socket.data.roomName ||
        (socket.data.documentId ? `document:${socket.data.documentId}` : null);
      if (oldRoomName) {
        await socket.leave(oldRoomName);
      }

      // Join the new room BEFORE loading history so live ops arriving during
      // streaming are not missed.
      await socket.join(roomName);
      socket.data.documentId = documentId;
      socket.data.roomName = roomName;
      console.log(`${socket.id} joined room ${roomName}`);

      const canEmit = () =>
        socket.connected && String(socket.data.documentId) === String(documentId);

      const cursor = Operation.find({ documentId })
        .sort({ sequence: 1 })
        .select("sequence operation -_id")
        .lean()
        .cursor();

      let chunk = [];
      let aborted = false;

      try {
        for await (const entry of cursor) {
          if (!canEmit()) {
            aborted = true;
            break;
          }

          chunk.push(entry);

          if (chunk.length >= HISTORY_CHUNK_SIZE) {
            if (!canEmit()) {
              aborted = true;
              break;
            }
            socket.emit("document-history", { operations: chunk });
            chunk = [];
          }
        }

        if (!aborted && chunk.length > 0) {
          if (!canEmit()) {
            aborted = true;
          } else {
            socket.emit("document-history", { operations: chunk });
          }
        }
      } finally {
        await cursor.close().catch((closeError) => {
          console.error("Could not close history cursor:", closeError);
        });
      }

      if (aborted || !canEmit()) {
        return;
      }

      socket.emit("joined-document", { documentId });
    } catch (error) {
      console.error("Could not validate document:", error);
      socket.emit("join-error", {
        message: "Could not join document",
      });
    }
  });
}
