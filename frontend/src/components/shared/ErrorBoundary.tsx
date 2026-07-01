// Error boundary. With a `fallback` it isolates a risky widget (e.g. Excalidraw); without one
// (e.g. wrapping the whole app) it shows a friendly full-page "something broke" screen instead
// of blanking the app.
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

function FullPageFallback() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-amber-50 px-6 text-center text-gray-900 dark:bg-gray-950 dark:text-white">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-3xl">💥</span>
      <h1 className="mt-4 text-2xl font-bold">Something broke</h1>
      <p className="mt-2 max-w-sm text-sm text-gray-600 dark:text-gray-400">
        An unexpected error crashed this page. Reloading usually fixes it — your progress on the
        server is safe.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          onClick={() => window.location.reload()}
          className="rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
        >
          Reload page
        </button>
        <a
          href="/dashboard"
          className="rounded-xl border border-black/10 px-5 py-2.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 hover:text-gray-900 dark:border-white/15 dark:text-gray-200 dark:hover:text-white"
        >
          Go to dashboard
        </a>
      </div>
    </div>
  );
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("ErrorBoundary caught:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? <FullPageFallback />;
    }
    return this.props.children;
  }
}
