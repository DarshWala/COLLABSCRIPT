import { useEffect, useState } from "react";
import { Link } from "react-router";
import { createDoc, listDocs } from "../api.js";

export default function DocList() {
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  
const [creating, setCreating] = useState(false);
const [createError, setCreateError] = useState(null);
const [successMessage, setSuccessMessage] = useState(null);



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

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight text-slate-950">
        Documents
      </h1>
      {content}

      <button class="bg-blue-600 text-white font-semibold px-4 py-2 rounded-lg shadow hover:bg-blue-700 transition">
        Create New Document
      </button>
    </main>
  );
}
