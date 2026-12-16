import Operation from "../../models/Operation.js";
import Doc from "../../models/Doc.js";
import { idKey } from "../../../shared/rga.js";

// ─── Helpers ────────────────────────────────────────────────────────────────

//! Codex: Phase 4 input bounds and allowlist copy for untrusted CRDT operations.
const MAX_CLIENT_ID_LENGTH = 128;
const MAX_COUNTER = Number.MAX_SAFE_INTEGER;

// Builds the unique string key that identifies an operation.
// insert:1@alice  or  delete:3@bob
function getOperationKey(operation) {
  if (operation.type === "insert") {
    return `insert:${idKey(operation.id)}`;
  }
  if (operation.type === "delete") {
    return `delete:${idKey(operation.target)}`;
  }
  return null;
}

// Checks that an RGA id object has the right shape: { counter: number, client: string }
function isValidId(id) {
  return (
    id &&
    typeof id === "object" &&
    Number.isInteger(id.counter) &&
    id.counter > 0 &&
    id.counter <= MAX_COUNTER &&
    typeof id.client === "string" &&
    id.client.length > 0 &&
    id.client.length <= MAX_CLIENT_ID_LENGTH
  );
}

function copyId(id) {
  return { counter: id.counter, client: id.client };
}

// Returns an allowlisted copy of a well-formed operation, or null if invalid.
function cleanOperation(operation) {
  if (!operation || typeof operation !== "object") return null;

  if (operation.type === "insert") {
    if (
      !isValidId(operation.id) ||
      typeof operation.value !== "string" ||
      Array.from(operation.value).length !== 1 ||
      (operation.after !== null && !isValidId(operation.after))
    ) {
      return null;
    }

    return {
      type: "insert",
      id: copyId(operation.id),
      value: operation.value,
      after: operation.after === null ? null : copyId(operation.after),
    };
  }

  if (operation.type === "delete") {
    if (!isValidId(operation.target)) return null;
    return { type: "delete", target: copyId(operation.target) };
  }

  return null;
}

// ─── Handler ────────────────────────────────────────────────────────────────

// Handles: "submit-operation"
// Validates, deduplicates, persists, then broadcasts to everyone else in the room.

export function registerOperationHandlers(socket) {
  socket.on("submit-operation", async (payload) => {
    const operation = cleanOperation(payload?.operation);
    const { documentId, roomName } = socket.data;

    // Must be in a room first
    if (!documentId || !roomName) {
      socket.emit("operation-error", {
        message: "Join a document before submitting operations",
      });
      return;
    }

    // Validate the op shape
    if (!operation) {
      socket.emit("operation-error", {
        message: "Invalid CRDT operation",
      });
      return;
    }

    const operationKey = getOperationKey(operation);

    try {
      // Deduplication check: if this exact op already exists, just confirm it
      const existingOperation = await Operation.findOne({
        documentId,
        operationKey,
      }).select("sequence");

      if (existingOperation) {
        socket.emit("operation-accepted", {
          operationKey,
          sequence: existingOperation.sequence,
          duplicate: true,
        });
        return;
      }

      const doc = await Doc.findByIdAndUpdate(
        documentId,
        { $inc: { nextSequence: 1 } },
        { returnDocument: "after" }
      ).select("nextSequence");

      if (!doc) {
        throw new Error("Document no longer exists");
      }

      const sequence = doc.nextSequence;

      const savedOperation = await Operation.create({
        documentId,
        sequence,
        operationKey,
        operation,
      });

      console.log(
        `${socket.id} saved ${operationKey} as sequence ${savedOperation.sequence}`
      );

      // Broadcast to every OTHER client in the same room
      socket.to(roomName).emit("remote-operation", {
        sequence: savedOperation.sequence,
        operation: savedOperation.operation,
      });

      // Confirm back to the sender
      socket.emit("operation-accepted", {
        operationKey,
        sequence: savedOperation.sequence,
        duplicate: false,
      });
    } catch (error) {
      // 11000 = MongoDB duplicate key — race condition hit the unique index
      // Safe to treat as a duplicate: find the winner and confirm it
      if (error?.code === 11000) {
        try {
          const existingOperation = await Operation.findOne({
            documentId,
            operationKey,
          }).select("sequence");

          if (existingOperation) {
            socket.emit("operation-accepted", {
              operationKey,
              sequence: existingOperation.sequence,
              duplicate: true,
            });
            return;
          }
        } catch (recoveryError) {
          console.error("Could not recover duplicate operation:", recoveryError);
        }
      }

      console.error("Could not save operation:", error);
      socket.emit("operation-error", {
        message: "Could not save operation",
      });
    }
  });
}
