import { spawn } from "node:child_process";
import { once } from "node:events";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { io } from "socket.io-client";
import Doc from "./models/Doc.js";
import Operation from "./models/Operation.js";
import { RGA } from "../shared/rga.js";

//! Codex: Phase 4 end-to-end test; starts its own server and removes all test data.
dotenv.config();

const port = Number(process.env.E2E_PORT || 5001);
const baseUrl = `http://localhost:${port}`;
const timeoutMs = 5_000;
const serverStartupTimeoutMs = 60_000;
const testPrefix = `e2e-${Date.now()}`;
let server;
let primaryDocument;
let secondDocument;
let failureReported = false;
const sockets = [];
const documentIdsForCleanup = [];

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function failAfter(label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), timeoutMs);
  });
  return { timeout, clear: () => clearTimeout(timer) };
}

async function waitFor(socket, eventName, matches = () => true) {
  const { timeout, clear } = failAfter(`waiting for ${eventName}`);
  const event = new Promise((resolve) => {
    function listener(payload) {
      if (!matches(payload)) return;
      socket.off(eventName, listener);
      resolve(payload);
    }
    socket.on(eventName, listener);
  });

  try {
    return await Promise.race([event, timeout]);
  } finally {
    clear();
  }
}

function waitForResult(socket, successEvent, errorEvent, matches = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${successEvent}`));
    }, timeoutMs);

    function onSuccess(payload) {
      if (!matches(payload)) return;
      cleanup();
      resolve(payload);
    }

    function onError(payload) {
      cleanup();
      reject(new Error(`${successEvent} failed: ${payload.message}`));
    }

    function cleanup() {
      clearTimeout(timer);
      socket.off(successEvent, onSuccess);
      socket.off(errorEvent, onError);
    }

    socket.on(successEvent, onSuccess);
    socket.on(errorEvent, onError);
  });
}

async function connectClient(name) {
  const socket = io(baseUrl, { forceNew: true, transports: ["websocket"] });
  sockets.push(socket);
  if (!socket.connected) await waitFor(socket, "connect");

  const rga = new RGA(name);
  socket.on("document-history", ({ operations }) => {
    for (const { operation } of operations) rga.apply(operation);
  });
  socket.on("remote-operation", ({ operation }) => rga.apply(operation));
  return { socket, rga };
}

async function joinDocument(client, documentId) {
  const joined = waitForResult(
    client.socket,
    "joined-document",
    "join-error",
    (payload) => payload.documentId === documentId,
  );
  client.socket.emit("join-document", { documentId });
  return joined;
}

async function submitOperation(socket, operation) {
  const operationKey = operation.type === "insert"
    ? `insert:${operation.id.counter}@${operation.id.client}`
    : `delete:${operation.target.counter}@${operation.target.client}`;
  const accepted = waitForResult(
    socket,
    "operation-accepted",
    "operation-error",
    (payload) => payload.operationKey === operationKey,
  );
  socket.emit("submit-operation", { operation });
  return accepted;
}

async function createDocument(title) {
  const response = await fetch(`${baseUrl}/api/docs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) throw new Error(`Could not create document: HTTP ${response.status}`);
  const document = await response.json();
  documentIdsForCleanup.push(document._id);
  return document;
}

function startServer() {
  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;
    const child = spawn(process.execPath, ["server.js"], {
      cwd: new URL(".", import.meta.url),
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => finish(new Error("Server did not start")), serverStartupTimeoutMs);
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        child.kill();
        reject(error);
      }
      else resolve(child);
    }
    function read(chunk) {
      output += chunk.toString();
      if (output.includes(`Server running on Port ${port}`)) finish();
    }

    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => finish(new Error(`Server exited early (${code}): ${output}`)));
  });
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  server.kill();
  await once(server, "exit");
  server = undefined;
}

async function check(name, work) {
  try {
    await work();
    console.log(`PASS: ${name}`);
    return true;
  } catch (error) {
    failureReported = true;
    console.error(`FAIL: ${name} — ${error.message}`);
    throw error;
  }
}

try {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing from .env");
  server = await startServer();
  await mongoose.connect(process.env.MONGODB_URI);

  primaryDocument = await createDocument(`${testPrefix}-primary`);
  secondDocument = await createDocument(`${testPrefix}-secondary`);
  const listResponse = await fetch(`${baseUrl}/api/docs`);
  if (!listResponse.ok) throw new Error("GET /api/docs failed");

  await check("0. REST hygiene", async () => {
    const invalidIdResponse = await fetch(`${baseUrl}/api/docs/aaaaaaaaaaaa`);
    if (invalidIdResponse.status !== 400) throw new Error("12-character junk ID was not rejected");

    const deletedDocument = await createDocument(`${testPrefix}-deleted`);
    await Operation.create({
      documentId: deletedDocument._id,
      sequence: 1,
      operationKey: `${testPrefix}-delete-check`,
      operation: { type: "insert", value: "x" },
    });
    const deleteResponse = await fetch(`${baseUrl}/api/docs/${deletedDocument._id}`, {
      method: "DELETE",
    });
    if (!deleteResponse.ok) throw new Error(`DELETE failed: HTTP ${deleteResponse.status}`);

    const remainingOperations = await Operation.countDocuments({ documentId: deletedDocument._id });
    if (remainingOperations !== 0) throw new Error("deleted document operations remain");
  });

  const alice = await connectClient(`${testPrefix}-alice`);
  const bob = await connectClient(`${testPrefix}-bob`);
  await Promise.all([joinDocument(alice, primaryDocument._id), joinDocument(bob, primaryDocument._id)]);

  await check("1. Live sync", async () => {
    const aliceOperation = alice.rga.localInsert(0, "A");
    const bobOperation = bob.rga.localInsert(0, "B");
    const aliceGetsBob = waitFor(alice.socket, "remote-operation", ({ operation }) => operation.id.client === bobOperation.id.client);
    const bobGetsAlice = waitFor(bob.socket, "remote-operation", ({ operation }) => operation.id.client === aliceOperation.id.client);
    await Promise.all([
      submitOperation(alice.socket, aliceOperation),
      submitOperation(bob.socket, bobOperation),
      aliceGetsBob,
      bobGetsAlice,
    ]);
    if (alice.rga.toString() !== bob.rga.toString()) throw new Error("replicas have different text");
    if (JSON.stringify(alice.rga.nodes) !== JSON.stringify(bob.rga.nodes)) {
      throw new Error("replicas have different node order");
    }
  });

  await check("2. Late joiner", async () => {
    const carol = await connectClient(`${testPrefix}-carol`);
    await joinDocument(carol, primaryDocument._id);
    if (carol.rga.toString() !== alice.rga.toString()) throw new Error("late joiner text differs");
    if (JSON.stringify(carol.rga.nodes) !== JSON.stringify(alice.rga.nodes)) {
      throw new Error("late joiner node order differs");
    }
  });

  await check("3. Sequence integrity", async () => {
    const writers = await Promise.all([
      connectClient(`${testPrefix}-sequence-a`),
      connectClient(`${testPrefix}-sequence-b`),
      connectClient(`${testPrefix}-sequence-c`),
    ]);
    await Promise.all(writers.map((writer) => joinDocument(writer, primaryDocument._id)));

    const submissions = writers.flatMap((writer, writerIndex) =>
      Array.from({ length: 3 }, (_, operationIndex) => submitOperation(writer.socket, {
        type: "insert",
        id: { counter: operationIndex + 1, client: `${testPrefix}-sequence-${writerIndex}` },
        value: String.fromCharCode(97 + writerIndex * 3 + operationIndex),
        after: null,
      })),
    );
    await Promise.all(submissions);

    const operations = await Operation.find({ documentId: primaryDocument._id })
      .sort({ sequence: 1 })
      .select("sequence -_id")
      .lean();
    const expected = Array.from({ length: operations.length }, (_, index) => index + 1);
    const actual = operations.map((operation) => operation.sequence);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`expected consecutive sequences, received ${actual.join(", ")}`);
    }
  });

  await check("4. Room isolation", async () => {
    const diana = await connectClient(`${testPrefix}-diana`);
    await joinDocument(diana, primaryDocument._id);
    await joinDocument(diana, secondDocument._id);

    let receivedOldRoomOperation = false;
    diana.socket.on("remote-operation", () => { receivedOldRoomOperation = true; });
    await submitOperation(alice.socket, {
      type: "insert",
      id: { counter: 99, client: `${testPrefix}-room-isolation` },
      value: "z",
      after: null,
    });
    await pause(400);
    if (receivedOldRoomOperation) throw new Error("switched client received an old-room operation");
  });

  await check("5. Dedup and validation", async () => {
    const operation = {
      type: "insert",
      id: { counter: 1, client: `${testPrefix}-dedup` },
      value: "d",
      after: null,
    };
    const first = await submitOperation(bob.socket, operation);
    const second = await submitOperation(bob.socket, operation);
    if (first.duplicate || !second.duplicate) throw new Error("duplicate operation was not identified");

    const operationCount = await Operation.countDocuments({
      documentId: primaryDocument._id,
      operationKey: `insert:${operation.id.counter}@${operation.id.client}`,
    });
    if (operationCount !== 1) throw new Error(`expected one stored duplicate, found ${operationCount}`);

    const rejected = waitFor(bob.socket, "operation-error");
    bob.socket.emit("submit-operation", {
      operation: { type: "insert", id: operation.id, value: "invalid", after: null },
    });
    await rejected;

    const response = await fetch(`${baseUrl}/api/docs`);
    if (!response.ok) throw new Error("server stopped after malformed operation");
  });

  await check("6. Persistence", async () => {
    const expected = new RGA("expected");
    const history = await Operation.find({ documentId: primaryDocument._id })
      .sort({ sequence: 1 })
      .select("operation -_id")
      .lean();
    for (const { operation } of history) expected.apply(operation);

    sockets.splice(0).forEach((socket) => socket.disconnect());
    await stopServer();
    server = await startServer();

    const persisted = await connectClient(`${testPrefix}-persisted`);
    await joinDocument(persisted, primaryDocument._id);
    if (persisted.rga.toString() !== expected.toString()) throw new Error("persisted text differs after restart");
    if (JSON.stringify(persisted.rga.nodes) !== JSON.stringify(expected.nodes)) {
      throw new Error("persisted node order differs after restart");
    }
  });
} catch (error) {
  if (!failureReported) console.error(`FAIL: setup — ${error.message}`);
  process.exitCode = 1;
} finally {
  sockets.splice(0).forEach((socket) => socket.disconnect());
  await stopServer();

  if (documentIdsForCleanup.length > 0 && mongoose.connection.readyState === 1) {
    await Operation.deleteMany({ documentId: { $in: documentIdsForCleanup } });
    await Doc.deleteMany({ _id: { $in: documentIdsForCleanup } });
    console.log("Cleaned up e2e test data");
  }
  await mongoose.disconnect();
}
