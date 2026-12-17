import mongoose from "mongoose";
import Doc from "../../models/Doc.js";
import Operation from "../../models/Operation.js";

// Handles: "join-document"
// Validates the document exists, joins the socket room,
// then sends back the full op history so the client can catch up.


//! Required next : make a testing file ete2 for testing the document switching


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

      const history = await Operation.find({ documentId })
        .sort({ sequence: 1 })
        .select("sequence operation -_id")
        .lean();

      const oldRoomName = socket.data.roomName ||
        (socket.data.documentId ? `document:${socket.data.documentId}` : null);
      if (oldRoomName) {
        await socket.leave(oldRoomName);
      }

      await socket.join(roomName);
      socket.data.documentId = documentId;
      socket.data.roomName = roomName;
      console.log(`${socket.id} joined room ${roomName}`);

      socket.emit("document-history", { operations: history });
      socket.emit("joined-document", { documentId });
    } catch (error) {
      console.error("Could not validate document:", error);
      socket.emit("join-error", {
        message: "Could not join document",
      });
    }
  });
}
