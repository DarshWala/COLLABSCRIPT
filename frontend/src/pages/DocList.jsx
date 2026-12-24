import { useEffect, useState } from "react";
import { Link } from "react-router";
import { createDoc, listDocs } from "../api.js";

export default function DocList() {
  // ── Document list state ───────────────────────────────────────────────
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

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
        {docs.map((doc) => (
          <li key={doc._id}>
            <Link
              to={`/docs/${doc._id}`}
              className="flex items-center justify-between gap-4 px-4 py-4 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-700"
            >
              <span className="font-medium text-slate-900">{doc.title}</span>
              <span className="shrink-0 text-sm text-slate-500">
                {new Date(doc.updatedAt).toLocaleString()}
              </span>
            </Link>
          </li>
        ))}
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