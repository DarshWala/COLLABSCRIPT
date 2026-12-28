import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { io } from "socket.io-client";
import { getDoc } from "../api.js";
import { API_URL } from "../lib/config";

//! Codex: Phase 5 document loading state for the future collaborative editor.
export default function EditorPage() {
  const { id } = useParams();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let ignore = false;

    async function loadDocument() {
      setLoading(true);
      setDocument(null);
      setError(null);

      try {
        const fetchedDocument = await getDoc(id);
        if (!ignore) setDocument(fetchedDocument);
      } catch (err) {
        if (!ignore) setError(err);
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    loadDocument();

    return () => {
      ignore = true;
    };
  }, [id]);

  // Connect only after getDoc succeeds. Invalid ids stay on the error page.
  useEffect(() => {
    if (!document || String(document._id) !== id) return;

    const socket = io(API_URL, { autoConnect: false });
    const documentId = id;

    function onConnect() {
      console.log("connect", { socketId: socket.id });
      socket.emit("join-document", { documentId });
    }

    function onDisconnect(reason) {
      console.log("disconnect", reason);
    }

    function onConnectError(error) {
      console.log("connect_error", error);
    }

    function onJoinedDocument(payload) {
      console.log("joined-document", payload);
    }

    function onDocumentHistory(payload) {
      const operations = Array.isArray(payload?.operations)
        ? payload.operations
        : [];
      console.log("document-history", payload);
      console.log("document-history operation count", operations.length);
      console.log(
        "document-history representative operation",
        operations[0] ?? null,
      );
    }

    function onJoinError(payload) {
      console.log("join-error", payload);
    }

    function onRemoteOperation(payload) {
      console.log("remote-operation", payload);
    }

    function onOperationError(payload) {
      console.log("operation-error", payload);
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("joined-document", onJoinedDocument);
    socket.on("document-history", onDocumentHistory);
    socket.on("join-error", onJoinError);
    socket.on("remote-operation", onRemoteOperation);
    socket.on("operation-error", onOperationError);
    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("joined-document", onJoinedDocument);
      socket.off("document-history", onDocumentHistory);
      socket.off("join-error", onJoinError);
      socket.off("remote-operation", onRemoteOperation);
      socket.off("operation-error", onOperationError);
      socket.disconnect();
    };
  }, [document, id]);

  if (loading) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
        <p className="text-sm text-slate-500">Loading document...</p>
      </main>
    );
  }

  if (error) {
    const isNotFound = error.status === 400 || error.status === 404;

    return (
      <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">
          {isNotFound ? "Document not found" : "Could not load document"}
        </h1>
        <p className="mt-3 text-sm text-slate-600">
          {isNotFound
            ? "This document does not exist or its link is invalid."
            : error.message || "Please try again later."}
        </p>
        <Link
          to="/"
          className="mt-6 inline-block text-sm font-medium text-sky-700 hover:text-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
        >
          Back to documents
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
      <Link
        to="/"
        className="text-sm font-medium text-sky-700 hover:text-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
      >
        ← Back to documents
      </Link>

      <h1 className="mt-6 text-3xl font-semibold tracking-tight text-slate-950">
        {document.title}
      </h1>

      <section className="mt-8 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
        <h2 className="text-lg font-semibold text-slate-900">Editor coming in Phase 6</h2>
        <p className="mt-2 text-sm text-slate-600">
          This document is ready for collaborative editing.
        </p>
      </section>
    </main>
  );
}
