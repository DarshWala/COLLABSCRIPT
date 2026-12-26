import { useEffect, useState } from "react";
import { Link } from "react-router";
import { createDoc, deleteDoc, listDocs, renameDoc } from "../api.js";
import { formatUpdatedAt } from "../lib/relativeTime.js";

export default function DocList() {
  // ── Document list state ───────────────────────────────────────────────
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  //! Codex: One inline editor and one in-flight state per document row.
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [savingId, setSavingId] = useState(null);
  const [rowErrors, setRowErrors] = useState({});

  // ── Create document & feedback state ──────────────────────────────────
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);

  // ── Create modal state ────────────────────────────────────────────────
  const [showModal, setShowModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");

  // ── Modal handlers ────────────────────────────────────────────────────
  function openModal() {
    setCreateError(null);
    setNewTitle("");
    setShowModal(true);
  }

  function closeModal() {
    if (creating) return; // don't close while a request is in flight
    setShowModal(false);
  }

  // ── Create document handler ───────────────────────────────────────────
  async function handleCreate(e) {
    e.preventDefault(); // stop the browser's default form submit/reload
    const title = newTitle.trim();
    if (!title) {
      setCreateError("Title can't be empty");
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const doc = await createDoc(title);
      setDocs((prev) => [doc, ...prev]); // new doc goes on top, no refetch needed
      setSuccessMessage(`Created "${doc.title}"`);
      setShowModal(false);
    } catch (err) {
      setCreateError(err.message || "Could not create document");
    } finally {
      setCreating(false);
    }
  }

  function clearRowError(id) {
    setRowErrors((currentErrors) => {
      const remainingErrors = { ...currentErrors };
      delete remainingErrors[id];
      return remainingErrors;
    });
  }

  function startEditing(doc) {
    clearRowError(doc._id);
    setEditingId(doc._id);
    setEditTitle(doc.title);
  }

  function cancelEditing() {
    if (savingId === editingId) return;
    setEditingId(null);
    setEditTitle("");
  }

  async function saveRename(doc) {
    if (savingId === doc._id) return;

    const title = editTitle.trim();
    if (!title) {
      setRowErrors((currentErrors) => ({
        ...currentErrors,
        [doc._id]: "Title cannot be empty.",
      }));
      return;
    }

    if (title === doc.title) {
      cancelEditing();
      return;
    }

    clearRowError(doc._id);
    setSavingId(doc._id);
    try {
      const updatedDoc = await renameDoc(doc._id, title);
      setDocs((currentDocs) =>
        currentDocs.map((item) =>
          item._id === doc._id ? updatedDoc : item,
        ),
      );
      setEditingId((currentId) => (currentId === doc._id ? null : currentId));
      setEditTitle("");
      setSuccessMessage(`Renamed to "${updatedDoc.title}"`);
    } catch (err) {
      setRowErrors((currentErrors) => ({
        ...currentErrors,
        [doc._id]: err.message || "Could not rename document.",
      }));
    } finally {
      setSavingId(null);
    }
  }

  async function handleDelete(doc) {
    if (savingId === doc._id) return;
    if (!window.confirm(`Delete "${doc.title}"? This cannot be undone.`)) return;

    clearRowError(doc._id);
    setSavingId(doc._id);
    try {
      await deleteDoc(doc._id);
      setDocs((currentDocs) =>
        currentDocs.filter((item) => item._id !== doc._id),
      );
      setEditingId((currentId) => (currentId === doc._id ? null : currentId));
      setSuccessMessage(`Deleted "${doc.title}"`);
    } catch (err) {
      setRowErrors((currentErrors) => ({
        ...currentErrors,
        [doc._id]: err.message || "Could not delete document.",
      }));
    } finally {
      setSavingId(null);
    }
  }

  function handleEditKeyDown(event, doc) {
    if (event.key === "Enter") {
      event.preventDefault();
      saveRename(doc);
    }

    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
    }
  }

  // ── Effect: auto-dismiss success toast after 3 seconds ────────────────
  useEffect(() => {
    if (!successMessage) return;
    const timer = setTimeout(() => setSuccessMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [successMessage]);

  // ── Effect: fetch documents on mount ──────────────────────────────────
  useEffect(() => {
    let ignore = false;

    async function loadDocs() {
      try {
        const fetchedDocs = await listDocs();
        if (!ignore) setDocs(fetchedDocs);
      } catch (err) {
        if (!ignore) setError(err.message || "Could not load docs");
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    loadDocs();

    return () => {
      ignore = true;
    };
  }, []);

  // ── Main content selection (loading / error / empty / list) ───────────
  let content;
  if (loading) {
    content = <p className="text-sm text-slate-500">Loading documents...</p>;
  } else if (error) {
    content = <p className="text-sm text-red-700">{error}</p>;
  } else if (docs.length === 0) {
    content = <p className="text-sm text-slate-500">No documents yet.</p>;
  } else {
    content = (
      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        {docs.map((doc) => {
          const isEditing = editingId === doc._id;
          const isSaving = savingId === doc._id;

          return (
            <li key={doc._id} className="px-4 py-3">
              <div className="flex items-center gap-4">
                {isEditing ? (
                  <div className="min-w-0 flex-1">
                    <input
                      aria-label={`New title for ${doc.title}`}
                      autoFocus
                      disabled={isSaving}
                      onChange={(event) => {
                        setEditTitle(event.target.value);
                        clearRowError(doc._id);
                      }}
                      onKeyDown={(event) => handleEditKeyDown(event, doc)}
                      value={editTitle}
                      className="w-full rounded border border-sky-700 px-2 py-1 text-slate-900 outline-none focus:ring-2 focus:ring-sky-300 disabled:bg-slate-100"
                    />
                  </div>
                ) : (
                  <Link
                    to={`/docs/${doc._id}`}
                    className="min-w-0 flex-1 rounded-sm py-1 transition-colors hover:text-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                  >
                    <p className="truncate font-medium text-slate-900">{doc.title}</p>
                  </Link>
                )}

                <span className="hidden shrink-0 text-sm text-slate-500 sm:block">
                  {formatUpdatedAt(doc.updatedAt)}
                </span>

                <div className="flex shrink-0 items-center gap-2">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        onClick={() => saveRename(doc)}
                        disabled={isSaving}
                        className="rounded px-2 py-1 text-sm text-sky-800 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isSaving ? "Saving…" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={cancelEditing}
                        disabled={isSaving}
                        className="rounded px-2 py-1 text-sm text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startEditing(doc)}
                      disabled={isSaving}
                      aria-label={`Rename ${doc.title}`}
                      className="rounded px-2 py-1 text-sm text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Rename
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(doc)}
                    disabled={isSaving}
                    aria-label={`Delete ${doc.title}`}
                    className="rounded px-2 py-1 text-sm text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isSaving && !isEditing ? "Deleting…" : "Delete"}
                  </button>
                </div>
              </div>
              {rowErrors[doc._id] && (
                <p role="alert" className="mt-2 text-sm text-red-700">
                  {rowErrors[doc._id]}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
      {/* Page header */}
      <h1 className="mb-8 text-3xl font-semibold tracking-tight text-slate-950">
        Documents
      </h1>

      {/* Document list (or loading/error/empty state) */}
      {content}

      {/* Primary action button */}
      <button
        className="bg-blue-600 text-white font-semibold px-4 py-2 rounded-lg shadow hover:bg-blue-700 transition"
        onClick={openModal}
      >
        Create New Document
      </button>

      {/* Success notification */}
      {successMessage && (
        <p className="mb-4 rounded bg-green-50 px-4 py-2 text-sm text-green-800">
          {successMessage}
        </p>
      )}

      {/* New document modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-10 flex items-center justify-center bg-black/40 px-4"
          onClick={closeModal}
        >
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl"
          >
            <h2 className="mb-4 text-lg font-semibold text-slate-900">
              New document
            </h2>
            <input
              autoFocus
              type="text"
              maxLength={100}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Document title"
              className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-blue-600"
            />
            {createError && (
              <p className="mt-2 text-sm text-red-700">{createError}</p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={closeModal}
                disabled={creating}
                className="rounded px-4 py-2 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {creating ? "Creating..." : "Create"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
