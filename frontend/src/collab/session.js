import { io } from "socket.io-client";
import { RGA, idKey } from "../../../shared/rga.js";
import { API_URL } from "../lib/config";

const MAX_BATCH_OPS = 500;
const ACK_TIMEOUT_MS = 10000;
const RETRY_DELAY_MS = 1500;

// Owns the RGA instance, outbox, and Socket.IO connection for one document.
// React talks to it through callbacks and public methods only.
export class CollabSession {
  constructor(documentId, callbacks = {}) {
    this.documentId = documentId;
    this.callbacks = callbacks;
    this.rga = new RGA(crypto.randomUUID());
    this.socket = null;
    this.status = "offline";
    this.disposed = false;
    this.handlers = null;

    this.outbox = [];
    this.inFlightCount = 0;
    this.joined = false;
    this.hasLoaded = false;
    this.generation = 0;
    this.manualOffline = false;
    this.flushScheduled = false;
    this.retryTimer = null;
    this.reconnectTimer = null;
  }

  _setStatus(status) {
    if (this.disposed) return;
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  _notifyRemoteChange() {
    if (this.disposed) return;
    this.callbacks.onRemoteChange?.();
  }

  _notifyLoadedChange(loaded) {
    if (this.disposed) return;
    this.callbacks.onLoadedChange?.(loaded);
  }

  _notifyOutboxChange() {
    if (this.disposed) return;
    this.callbacks.onOutboxChange?.(this.outbox.length);
  }

  _clearRetryTimer() {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _scheduleRetry() {
    if (this.disposed || this.manualOffline || this.retryTimer !== null) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this._flush();
    }, RETRY_DELAY_MS);
  }

  _scheduleFlush() {
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      this._flush();
    });
  }

  _flush() {
    if (
      this.disposed ||
      this.manualOffline ||
      !this.socket ||
      !this.socket.connected ||
      !this.joined ||
      this.status === "error" ||
      this.inFlightCount !== 0 ||
      this.outbox.length === 0
    ) {
      return;
    }

    const chunk = this.outbox.slice(0, MAX_BATCH_OPS);
    this.inFlightCount = chunk.length;
    const gen = this.generation;

    this.socket
      .timeout(ACK_TIMEOUT_MS)
      .emit("submit-operations", { operations: chunk }, (err, response) => {
        this._onBatchAck(gen, chunk.length, err, response);
      });
  }

  _onBatchAck(gen, count, err, response) {
    if (this.disposed || gen !== this.generation) return;

    this.inFlightCount = 0;

    if (err || !response || typeof response !== "object") {
      if (err) {
        console.error("submit-operations timeout:", err);
      } else {
        console.error("submit-operations invalid acknowledgement:", response);
      }
      this._scheduleRetry();
      return;
    }

    if (response.ok === true) {
      this.outbox.splice(0, count);
      this._notifyOutboxChange();
      this._flush();
      return;
    }

    if (response.retryable === true) {
      console.error("submit-operations retryable error:", response.error);
      this._scheduleRetry();
      return;
    }

    console.error("submit-operations rejected batch:", response.error);
    this.outbox.splice(0, count);
    this._notifyOutboxChange();
    this._flush();
  }

  connect() {
    if (this.disposed || this.socket) return;

    this._setStatus("connecting");

    const socket = io(API_URL, { autoConnect: false });
    this.socket = socket;

    const handlers = {
      connect: () => {
        if (this.disposed || this.manualOffline) return;
        console.log("connect", { socketId: socket.id });
        this._clearReconnectTimer();
        this._clearRetryTimer();
        this.generation += 1;
        this.joined = false;
        this.inFlightCount = 0;
        this._setStatus("connecting");
        socket.emit("join-document", { documentId: this.documentId });
      },

      disconnect: (reason) => {
        if (this.disposed) return;
        console.log("disconnect", reason);
        this.joined = false;
        this.inFlightCount = 0;
        this._clearRetryTimer();
        this._setStatus("offline");

        if (
          reason === "io server disconnect" &&
          !this.disposed &&
          !this.manualOffline
        ) {
          this._clearReconnectTimer();
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.disposed && !this.manualOffline && this.socket) {
              this._setStatus("connecting");
              this.socket.connect();
            }
          }, RETRY_DELAY_MS);
        }
      },

      connect_error: (error) => {
        if (this.disposed) return;
        console.error("connect_error", error);
        this._setStatus("offline");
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
      },

      "joined-document": (payload) => {
        if (this.disposed) return;
        console.log("joined-document", payload);
        this.joined = true;

        if (!this.hasLoaded) {
          this.hasLoaded = true;
          this._notifyLoadedChange(true);
        }

        this._setStatus("connected");
        this._notifyRemoteChange();
        this._flush();
      },

      "join-error": (payload) => {
        if (this.disposed) return;
        console.error("join-error", payload);
        this.joined = false;
        this._clearRetryTimer();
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

        if (flushed) {
          this.callbacks.onRemoteOperation?.({
            operation,
            index: -1,
            text,
            flushed: true,
          });
          this._notifyRemoteChange();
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
            this._notifyRemoteChange();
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
          this._notifyRemoteChange();
        }
      },

      "remote-operations": (payload) => {
        if (this.disposed) return;
        if (!Array.isArray(payload?.operations)) return;
        console.log("remote-operations", { count: payload.operations.length });

        for (const entry of payload.operations) {
          if (entry?.operation) {
            this.rga.apply(entry.operation);
          }
        }

        this._notifyRemoteChange();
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

  goOffline() {
    if (this.disposed || this.manualOffline) return;
    this.manualOffline = true;
    this._clearRetryTimer();
    this._clearReconnectTimer();
    this.joined = false;
    this.inFlightCount = 0;

    if (this.socket) {
      this.socket.disconnect();
    }

    this._setStatus("offline");
  }

  goOnline() {
    if (this.disposed || !this.manualOffline) return;
    this.manualOffline = false;

    if (this.socket) {
      this._setStatus("connecting");
      this.socket.connect();
    }
  }

  disconnect() {
    if (this.disposed) return;
    this.disposed = true;
    this.joined = false;
    this.inFlightCount = 0;
    this._clearRetryTimer();
    this._clearReconnectTimer();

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
    this.outbox.push(operation);
    this._notifyOutboxChange();
    this._scheduleFlush();
    return operation;
  }

  localDelete(index) {
    // RGA.localDelete creates the operation and calls this.apply(op) internally.
    const operation = this.rga.localDelete(index);
    this.outbox.push(operation);
    this._notifyOutboxChange();
    this._scheduleFlush();
    return operation;
  }

  getText() {
    return this.rga.toString();
  }
}
