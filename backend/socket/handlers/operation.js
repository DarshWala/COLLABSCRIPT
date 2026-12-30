import Operation from "../../models/Operation.js";
import Doc from "../../models/Doc.js";
import { idKey } from "../../../shared/rga.js";

// ─── Helpers ────────────────────────────────────────────────────────────────

//! Codex: Phase 4 input bounds and allowlist copy for untrusted CRDT operations.
const MAX_CLIENT_ID_LENGTH = 128;
const MAX_COUNTER = Number.MAX_SAFE_INTEGER;
const MAX_BATCH_OPS = 1000;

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

  // Handles: "submit-operations"
  // Validates, deduplicates, reserves a sequence block, bulk-upserts, then
  // broadcasts really-inserted ops as one "remote-operations" event.
  socket.on("submit-operations", async (payload, ack) => {
    let replied = false;
    function reply(response) {
      if (replied || typeof ack !== "function") return;
      replied = true;
      ack(response);
    }

    try {
      const { documentId, roomName } = socket.data;
      if (!documentId || !roomName) {
        reply({
          ok: false,
          retryable: false,
          error: "Join a document before submitting operations",
        });
        return;
      }

      if (
        !payload ||
        typeof payload !== "object" ||
        !Array.isArray(payload.operations) ||
        payload.operations.length < 1 ||
        payload.operations.length > MAX_BATCH_OPS
      ) {
        reply({ ok: false, retryable: false, error: "Invalid batch" });
        return;
      }

      const cleanedOperations = [];
      for (let i = 0; i < payload.operations.length; i += 1) {
        const cleaned = cleanOperation(payload.operations[i]);
        if (!cleaned) {
          reply({
            ok: false,
            retryable: false,
            error: `Invalid operation at index ${i}`,
          });
          return;
        }
        cleanedOperations.push(cleaned);
      }

      // Deduplicate within the batch, keeping the first occurrence and order.
      const seenKeys = new Set();
      const uniqueEntries = [];
      let totalDuplicates = 0;

      for (const operation of cleanedOperations) {
        const operationKey = getOperationKey(operation);
        if (seenKeys.has(operationKey)) {
          totalDuplicates += 1;
          continue;
        }
        seenKeys.add(operationKey);
        uniqueEntries.push({ operationKey, operation });
      }

      // Exclude operations already persisted for this document.
      const existingDocs = await Operation.find({
        documentId,
        operationKey: { $in: uniqueEntries.map((entry) => entry.operationKey) },
      })
        .select("operationKey")
        .lean();

      const existingKeys = new Set(existingDocs.map((d) => d.operationKey));
      const toInsert = uniqueEntries.filter(
        (entry) => !existingKeys.has(entry.operationKey),
      );
      totalDuplicates += uniqueEntries.length - toInsert.length;

      if (toInsert.length === 0) {
        reply({ ok: true, accepted: 0, duplicates: totalDuplicates });
        return;
      }

      // Reserve a contiguous block of sequence numbers in one atomic update.
      const n = toInsert.length;
      const doc = await Doc.findByIdAndUpdate(
        documentId,
        { $inc: { nextSequence: n } },
        { returnDocument: "after" },
      ).select("nextSequence");

      if (!doc) {
        reply({
          ok: false,
          retryable: false,
          error: "Document no longer exists",
        });
        return;
      }

      const end = doc.nextSequence;
      const start = end - n + 1;
      const assigned = toInsert.map((entry, idx) => ({
        operationKey: entry.operationKey,
        operation: entry.operation,
        sequence: start + idx,
      }));

      // Upsert with $setOnInsert so duplicates lost in a race are ignored.
      // documentId and operationKey come from the filter automatically.
      const bulkOps = assigned.map((entry) => ({
        updateOne: {
          filter: { documentId, operationKey: entry.operationKey },
          update: {
            $setOnInsert: {
              sequence: entry.sequence,
              operation: entry.operation,
            },
          },
          upsert: true,
        },
      }));

      const result = await Operation.bulkWrite(bulkOps, { ordered: false });

      let inserted = [];
      if (
        result &&
        result.upsertedIds &&
        typeof result.upsertedIds === "object"
      ) {
        const upsertedIndices = Object.keys(result.upsertedIds)
          .map((key) => Number(key))
          .filter(
            (idx) => Number.isInteger(idx) && idx >= 0 && idx < assigned.length,
          )
          .sort((a, b) => a - b);

        inserted = upsertedIndices.map((idx) => assigned[idx]);
      } else {
        // Fallback when upsertedIds is unavailable: match assigned sequences.
        const storedDocs = await Operation.find({
          documentId,
          operationKey: { $in: assigned.map((entry) => entry.operationKey) },
        })
          .select("operationKey sequence")
          .lean();

        const storedSequenceByKey = new Map(
          storedDocs.map((d) => [d.operationKey, d.sequence]),
        );

        inserted = assigned.filter(
          (entry) =>
            storedSequenceByKey.get(entry.operationKey) === entry.sequence,
        );
      }

      const insertedCount = inserted.length;
      // Sequence numbers reserved for upsert-ignored duplicates leave harmless gaps.
      totalDuplicates += assigned.length - insertedCount;

      if (insertedCount > 0) {
        socket.to(roomName).emit("remote-operations", {
          operations: inserted.map((entry) => ({
            sequence: entry.sequence,
            operation: entry.operation,
          })),
        });
      }

      console.log(
        `${socket.id} batch saved ${insertedCount} ops (${totalDuplicates} duplicates)`,
      );

      reply({
        ok: true,
        accepted: insertedCount,
        duplicates: totalDuplicates,
      });
    } catch (error) {
      console.error("Could not save operations:", error);
      reply({
        ok: false,
        retryable: true,
        error: "Could not save operations",
      });
    }
  });
}
