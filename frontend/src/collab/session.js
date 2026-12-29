import { io } from "socket.io-client";
import { RGA, idKey } from "../../../shared/rga.js";
import { API_URL } from "../lib/config";

// Owns the RGA instance and the Socket.IO connection for one document.
// React talks to it through callbacks and public methods only.
export class CollabSession {
  constructor(documentId, callbacks = {}) {
    this.documentId = documentId;
    this.callbacks = callbacks;
    this.rga = new RGA(crypto.randomUUID());
    this.socket = null;
    this.status = "disconnected";
    this.disposed = false;
    this.handlers = null;
  }

  _setStatus(status) {
    if (this.disposed) return;
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  _notifyTextChange() {
    if (this.disposed) return;
    this.callbacks.onTextChange?.(this.getText());
  }

  connect() {
    if (this.disposed || this.socket) return;

    this._setStatus("connecting");

    const socket = io(API_URL, { autoConnect: false });
    this.socket = socket;

    const handlers = {
      connect: () => {
        if (this.disposed) return;
        console.log("connect", { socketId: socket.id });
        this._setStatus("connecting");
        socket.emit("join-document", { documentId: this.documentId });
      },

      disconnect: (reason) => {
        if (this.disposed) return;
        console.log("disconnect", reason);
        this._setStatus("disconnected");
      },

      connect_error: (error) => {
        if (this.disposed) return;
        console.error("connect_error", error);
        this._setStatus("error");
      },

      "document-history": (payload) => {
        if (this.disposed) return;
        const operations = Array.isArray(payload?.operations)
          ? payload.operations
          : [];
        console.log("document-history", { count: operations.length });

        for (const entry of operations) {
          if (entry?.operation) {
            this.rga.apply(entry.operation);
          }
        }

        this._notifyTextChange();
        this.callbacks.onHistory?.(this.getText());
      },

      "joined-document": (payload) => {
        if (this.disposed) return;
        console.log("joined-document", payload);
        this._setStatus("connected");
      },

      "join-error": (payload) => {
        if (this.disposed) return;
        console.error("join-error", payload);
        this._setStatus("error");
      },

      "remote-operation": (payload) => {
        if (this.disposed) return;
        console.log("remote-operation", payload);

        const operation = payload?.operation;
        if (!operation) return;

        // Capture pre-apply state so deletes keep their visible index and
        // duplicates or out-of-order pending flushes are handled accurately.
        const prevPendingCount = this.rga.pending.length;
        const alreadyInserted =
          operation.type === "insert" && this.rga.byId.has(idKey(operation.id));
        const deleteIndex =
          operation.type === "delete"
            ? this.rga.visibleIndexOf(operation.target)
            : -1;

        this.rga.apply(operation);

        const flushed = this.rga.pending.length < prevPendingCount;
        const text = this.getText();
        this._notifyTextChange();

        if (flushed) {
          this.callbacks.onRemoteOperation?.({
            operation,
            index: -1,
            text,
            flushed: true,
          });
          return;
        }

        if (operation.type === "insert" && !alreadyInserted) {
          const insertIndex = this.rga.visibleIndexOf(operation.id);
          if (insertIndex >= 0) {
            this.callbacks.onRemoteOperation?.({
              operation,
              index: insertIndex,
              text,
              flushed: false,
            });
          }
          return;
        }

        if (operation.type === "delete" && deleteIndex >= 0) {
          this.callbacks.onRemoteOperation?.({
            operation,
            index: deleteIndex,
            text,
            flushed: false,
          });
        }
      },

      "operation-accepted": (payload) => {
        if (this.disposed) return;
        console.log("operation-accepted", payload);
      },

      "operation-error": (payload) => {
        if (this.disposed) return;
        console.error("operation-error", payload);
      },
    };

    this.handlers = handlers;
    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event, handler);
    }

    socket.connect();
  }

  disconnect() {
    if (this.disposed) return;
    this.disposed = true;

    const socket = this.socket;
    this.socket = null;

    if (socket) {
      if (this.handlers) {
        for (const [event, handler] of Object.entries(this.handlers)) {
          socket.off(event, handler);
        }
      }
      socket.disconnect();
    }

    this.handlers = null;
  }

  localInsert(index, char) {
    // RGA.localInsert creates the operation and calls this.apply(op) internally.
    const operation = this.rga.localInsert(index, char);

    // Only emit when actively connected so offline ops are not silently
    // buffered by Socket.IO. Part G will add an explicit outbox.
    if (this.socket?.connected) {
      this.socket.emit("submit-operation", { operation });
    }

    this._notifyTextChange();
    return operation;
  }

  localDelete(index) {
    // RGA.localDelete creates the operation and calls this.apply(op) internally.
    const operation = this.rga.localDelete(index);

    if (this.socket?.connected) {
      this.socket.emit("submit-operation", { operation });
    }

    this._notifyTextChange();
    return operation;
  }

  getText() {
    return this.rga.toString();
  }
}
