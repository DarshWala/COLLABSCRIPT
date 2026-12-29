import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { getDoc } from "../api.js";
import { CollabSession } from "../collab/session.js";
import Editor from "../components/Editor.jsx";

//! Codex: Phase 5 document loading state for the future collaborative editor.
export default function EditorPage() {
  const { id } = useParams();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("disconnected");
  const [showInsertForm, setShowInsertForm] = useState(false);
  const [charInput, setCharInput] = useState("");
  const [insertError, setInsertError] = useState("");
  const sessionRef = useRef(null);

  useEffect(() => {
    let ignore = false;

    async function loadDocument() {
      setLoading(true);
      setDocument(null);
      setError(null);
      setText("");
      setStatus("disconnected");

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

  // Keep the browser tab title in sync with the loaded document's name.
  useEffect(() => {
    if (!document?.title) return;

    const previousTitle = window.document.title;
    window.document.title = document.title;

    return () => {
      window.document.title = previousTitle;
    };
  }, [document?.title]);

  // Connect only after getDoc succeeds. Invalid ids stay on the error page.
  useEffect(() => {
    if (!document || String(document._id) !== id) return;

    let cancelled = false;

    const session = new CollabSession(id, {
      onTextChange: (nextText) => {
        if (!cancelled) setText(nextText);
      },
      onStatusChange: (nextStatus) => {
        if (!cancelled) setStatus(nextStatus);
      },
    });

    sessionRef.current = session;
    session.connect();

    return () => {
      cancelled = true;
      session.disconnect();
      if (sessionRef.current === session) {
        sessionRef.current = null;
      }
    };
  }, [document, id]);

  function handleOpenInsertForm() {
    setShowInsertForm(true);
    setCharInput("");
    setInsertError("");
  }

  function handleCancelInsert() {
    setShowInsertForm(false);
    setCharInput("");
    setInsertError("");
  }

  function handleInsertSubmit(event) {
    event.preventDefault();

    const codePoints = Array.from(charInput);
    if (codePoints.length !== 1) {
      setInsertError("Enter exactly one character.");
      return;
    }

    const session = sessionRef.current;
    if (!session) return;

    const index = Array.from(session.getText()).length;
    session.localInsert(index, codePoints[0]);

    setShowInsertForm(false);
    setCharInput("");
    setInsertError("");
  }

  function handleInsertKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      handleCancelInsert();
    }
  }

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

      <section className="mt-8 rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Editor (local only, not synced yet)
        </h2>
        <Editor />
      </section>

      <section className="mt-8 rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-slate-600">
            Status:{" "}
            <span className="font-medium text-slate-900">{status}</span>
          </p>

          {!showInsertForm && (
            <button
              type="button"
              onClick={handleOpenInsertForm}
              className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
            >
              Insert character
            </button>
          )}
        </div>

        {showInsertForm && (
          <form
            onSubmit={handleInsertSubmit}
            onKeyDown={handleInsertKeyDown}
            className="mt-4 flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="insert-char-input" className="sr-only">
                Character to insert
              </label>
              <input
                id="insert-char-input"
                type="text"
                autoFocus
                value={charInput}
                onChange={(event) => {
                  setCharInput(event.target.value);
                  if (insertError) setInsertError("");
                }}
                placeholder="One character"
                className="w-40 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-700"
              />
              <button
                type="submit"
                className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={handleCancelInsert}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
              >
                Cancel
              </button>
            </div>
            {insertError && (
              <p role="alert" className="text-sm text-red-600">
                {insertError}
              </p>
            )}
          </form>
        )}

        <pre className="mt-4 min-h-40 whitespace-pre-wrap break-words rounded-md border border-slate-200 bg-slate-50 p-4 font-mono text-sm text-slate-900">
          {text}
        </pre>
      </section>
    </main>
  );
}
