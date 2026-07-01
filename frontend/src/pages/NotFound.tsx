// 404 — any unmatched route. Standalone (no auth/shell) so it works everywhere.
import { Link } from "react-router-dom";

import { ArrowRightIcon } from "../components/shared/icons";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-amber-50 px-6 text-center text-gray-900 dark:bg-gray-950 dark:text-white">
      <div className="relative">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 mx-auto h-40 w-40 rounded-full bg-gradient-to-br from-amber-500/30 to-rose-500/30 blur-3xl" />
        <h1 className="bg-gradient-to-br from-amber-500 to-rose-500 bg-clip-text text-8xl font-black tracking-tight text-transparent sm:text-9xl">
          404
        </h1>
      </div>
      <h2 className="mt-4 text-2xl font-bold">This page took a wrong turn</h2>
      <p className="mt-2 max-w-sm text-sm text-gray-600 dark:text-gray-400">
        The page you're looking for doesn't exist, moved, or the link was mistyped. Let's get you back on track.
      </p>
      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/dashboard"
          className="group inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
        >
          Go to dashboard
          <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </Link>
        <Link
          to="/"
          className="rounded-xl border border-black/10 px-5 py-2.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 hover:text-gray-900 dark:border-white/15 dark:text-gray-200 dark:hover:text-white"
        >
          Back to home
        </Link>
      </div>
    </div>
  );
}
