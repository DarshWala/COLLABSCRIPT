import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Compartment, Transaction } from "@codemirror/state";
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
    if (count === codePointIndex) break;x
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

const STATUS_LABELS = {
  connected: "Connected",
  connecting: "Connecting…",
  offline: "Offline — edits are kept and will sync when back online",
  error: "Error",
};

//! Codex: Phase 5 document loading state for the collaborative editor.
export default function EditorPage() {
  const { id } = useParams();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState("connecting");
  const [loaded, setLoaded] = useState(false);
  const [unsynced, setUnsynced] = useState(0);
  const [simulatedOffline, setSimulatedOffline] = useState(false);

  const sessionRef = useRef(null);
  const viewRef = useRef(null);
  const historyLoadedRef = useRef(false);

  const [editorSetup] = useState(() => {
    const listenerCompartment = new Compartment();
    return {
      listenerCompartment,
      extensions: [listenerCompartment.of([])],
    };
  });

  const handleViewReady = useCallback(
    (view) => {
      viewRef.current = view;
      if (!view) return;

      // Attach the update listener via a compartment so the listener can read
      // sessionRef safely without accessing a ref during render or recreating EditorView.
      view.dispatch({
        effects: editorSetup.listenerCompartment.reconfigure(
          EditorView.updateListener.of((update) => {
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
          }),
        ),
      });

      // If history arrived before CodeMirror finished mounting, load the latest RGA text now.
      if (historyLoadedRef.current && sessionRef.current) {
        replaceEditorDoc(view, sessionRef.current.getText());
      }
    },
    [editorSetup],
  );

  useEffect(() => {
    let ignore = false;

    async function loadDocument() {
      setLoading(true);
      setDocument(null);
      setError(null);
      setStatus("connecting");
      setLoaded(false);
      setUnsynced(0);
      setSimulatedOffline(false);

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
      onLoadedChange: (nextLoaded) => {
        if (cancelled) return;
        historyLoadedRef.current = nextLoaded;
        setLoaded(nextLoaded);
      },
      onOutboxChange: (count) => {
        if (!cancelled) setUnsynced(count);
      },
      onRemoteChange: () => {
        if (cancelled) return;
        if (viewRef.current) {
          replaceEditorDoc(viewRef.current, session.getText());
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

  function handleToggleOffline() {
    const session = sessionRef.current;
    if (!session) return;

    if (simulatedOffline) {
      setSimulatedOffline(false);
      session.goOnline();
    } else {
      setSimulatedOffline(true);
      session.goOffline();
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
        <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
            <p>
              Status:{" "}
              <span className="font-medium text-slate-900">
                {STATUS_LABELS[status] || status}
              </span>
            </p>
            {unsynced > 0 && (
              <p className="font-medium text-amber-700">
                Unsynced edits: {unsynced}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={!loaded}
            onClick={handleToggleOffline}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
          >
            {simulatedOffline ? "Go online" : "Go offline"}
          </button>
        </div>

        <Editor
          key={id}
          readOnly={!loaded || status === "error"}
          extensions={editorSetup.extensions}
          onViewReady={handleViewReady}
        />
      </section>
    </main>
  );
}
