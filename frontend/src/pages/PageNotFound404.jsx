import { Link } from "react-router";

export default function PageNotFound404() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-12 sm:px-8">
      <p className="text-sm font-medium text-slate-500">404</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
        Page not found
      </h1>
      <p className="mt-3 text-sm text-slate-600">
        This page does not exist.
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
