import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getDoc } from "../api.js";
import { CollabSession } from "../collab/session.js";
import Editor from "../components/Editor.jsx";

const REMOTE_ANNOTATIONS = [
  Transaction.remote.of(true),
  Transaction.addToHistory.of(false),
];

// CodeMirror offsets are UTF-16 code units; the RGA stores one Unicode code point per node.
function utf16ToCodePointIndex(text, utf16Offset) {
  return Array.from(text.slice(0, utf16Offset)).length;
}

function codePointIndexToUtf16(text, codePointIndex) {
  let utf16 = 0;
  let count = 0;
  for (const cp of text) {
    if (count === codePointIndex) break;
    utf16 += cp.length;
    count++;
  }
  return utf16;
}

function codePointRangeAt(text, codePointIndex) {
  let utf16 = 0;
  let count = 0;
  for (const cp of text) {
    if (count === codePointIndex) {
      return { from: utf16, to: utf16 + cp.length };
    }
    utf16 += cp.length;
    count++;
  }
  return null;
}

function replaceEditorDoc(view, nextText) {
  const currentText = view.state.doc.toString();
  if (currentText === nextText) return;

  view.dispatch({
    changes: { from: 0, to: currentText.length, insert: nextText },
    annotations: REMOTE_ANNOTATIONS,
  });
}

function applyRemoteOperationToView(view, payload) {
  const { operation, index, text, flushed } = payload;

  if (flushed) {
    replaceEditorDoc(view, text);
    return;
  }

  const currentText = view.state.doc.toString();

  if (operation.type === "insert") {
    const from = codePointIndexToUtf16(currentText, index);
    view.dispatch({
      changes: { from, to: from, insert: operation.value },
      annotations: REMOTE_ANNOTATIONS,
    });
    return;
  }

  if (operation.type === "delete") {
    const range = codePointRangeAt(currentText, index);
    if (!range) return;

    view.dispatch({
      changes: range,
      annotations: REMOTE_ANNOTATIONS,
    });
  }
}

function applyChangesToSession(session, changes, beforeText) {
  const edits = [];
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    edits.push({ fromA, toA, insertedText: inserted.toString() });
  });

  // Process right-to-left so earlier edits' original UTF-16 offsets stay valid.
  for (let i = edits.length - 1; i >= 0; i--) {
    const { fromA, toA, insertedText } = edits[i];
    const startIndex = utf16ToCodePointIndex(beforeText, fromA);
    const deleteCount = utf16ToCodePointIndex(
      beforeText.slice(fromA),
      toA - fromA,
    );

    for (let d = 0; d < deleteCount; d++) {
      session.localDelete(startIndex);
    }

    const insertedChars = Array.from(insertedText);
    for (let k = 0; k < insertedChars.length; k++) {
      session.localInsert(startIndex + k, insertedChars[k]);
    }
  }
}

//! Codex: Phase 5 document loading state for the collaborative editor.
export default function EditorPage() {
  const { id } = useParams();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState("disconnected");

  const sessionRef = useRef(null);
  const viewRef = useRef(null);
  const historyLoadedRef = useRef(false);
  const onDocUpdateRef = useRef(null);

  const [editorExtensions] = useState(() => [
    EditorView.updateListener.of((update) => {
      onDocUpdateRef.current?.(update);
    }),
  ]);

  // Keep the update listener wired to the active session without recreating EditorView.
  useEffect(() => {
    onDocUpdateRef.current = (update) => {
      if (!update.docChanged) return;
      const session = sessionRef.current;
      if (!session) return;

      let beforeText = update.startState.doc.toString();
      for (const tr of update.transactions) {
        if (!tr.docChanged) continue;
        if (!tr.annotation(Transaction.remote)) {
          applyChangesToSession(session, tr.changes, beforeText);
        }
        beforeText = tr.newDoc.toString();
      }
    };

    return () => {
      onDocUpdateRef.current = null;
    };
  }, []);

  const handleViewReady = useCallback((view) => {
    viewRef.current = view;

    // If history arrived before CodeMirror finished mounting, load the latest RGA text now.
    if (view && historyLoadedRef.current && sessionRef.current) {
      replaceEditorDoc(view, sessionRef.current.getText());
    }
  }, []);

  useEffect(() => {
    let ignore = false;

    async function loadDocument() {
      setLoading(true);
      setDocument(null);
      setError(null);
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
    historyLoadedRef.current = false;

    const session = new CollabSession(id, {
      onStatusChange: (nextStatus) => {
        if (!cancelled) setStatus(nextStatus);
      },
      onHistory: (historyText) => {
        if (cancelled) return;
        historyLoadedRef.current = true;
        if (viewRef.current) {
          replaceEditorDoc(viewRef.current, historyText);
        }
      },
      onRemoteOperation: (payload) => {
        if (cancelled) return;
        if (viewRef.current) {
          applyRemoteOperationToView(viewRef.current, payload);
        }
      },
    });

    sessionRef.current = session;
    session.connect();

    return () => {
      cancelled = true;
      historyLoadedRef.current = false;
      session.disconnect();
      if (sessionRef.current === session) {
        sessionRef.current = null;
      }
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

      <section className="mt-8 rounded-lg border border-slate-200 bg-white p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-slate-600">
            Status:{" "}
            <span className="font-medium text-slate-900">{status}</span>
          </p>
        </div>

        <Editor
          extensions={editorExtensions}
          onViewReady={handleViewReady}
        />
      </section>
    </main>
  );
}
