// Reusable error display. Pass a raw thrown error (it gets classified via describeError) OR an
// explicit title/message. Renders a friendly block with an optional Retry. Two sizes: a centered
// card (default) and a compact inline banner.
import { describeError, type ErrorKind } from "../../lib/api";
import { InfoIcon, RetryIcon } from "./icons";

const TONE: Record<ErrorKind, { ring: string; icon: string; chip: string }> = {
  offline: { ring: "border-amber-500/30", icon: "text-amber-500", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  timeout: { ring: "border-amber-500/30", icon: "text-amber-500", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  ratelimit: { ring: "border-amber-500/30", icon: "text-amber-500", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  server: { ring: "border-rose-500/30", icon: "text-rose-500", chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
  auth: { ring: "border-rose-500/30", icon: "text-rose-500", chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
  forbidden: { ring: "border-rose-500/30", icon: "text-rose-500", chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
  notfound: { ring: "border-black/10 dark:border-white/10", icon: "text-gray-400", chip: "bg-gray-500/15 text-gray-600 dark:text-gray-300" },
  validation: { ring: "border-amber-500/30", icon: "text-amber-500", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  unknown: { ring: "border-rose-500/30", icon: "text-rose-500", chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
};

interface Props {
  error?: unknown;            // a thrown error to classify…
  title?: string;             // …or override the title / message directly
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
}

export default function ErrorState({ error, title, message, onRetry, retryLabel = "Try again", compact = false }: Props) {
  const d = error !== undefined ? describeError(error) : null;
  const kind: ErrorKind = d?.kind ?? "unknown";
  const tone = TONE[kind];
  const heading = title ?? d?.title ?? "Something went wrong";
  const body = message ?? d?.message ?? "";
  const canRetry = !!onRetry && (d ? d.retryable : true);

  if (compact) {
    return (
      <div className={`flex items-start gap-2.5 rounded-lg border bg-white px-3 py-2 text-sm dark:bg-white/[0.04] ${tone.ring}`}>
        <InfoIcon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.icon}`} />
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-gray-900 dark:text-white">{heading}</span>
          {body && <span className="text-gray-600 dark:text-gray-400"> — {body}</span>}
        </div>
        {canRetry && (
          <button onClick={onRetry} className="shrink-0 font-semibold text-amber-600 underline-offset-2 hover:underline dark:text-amber-400">
            {retryLabel}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`mx-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border bg-white p-8 text-center shadow-sm dark:bg-white/[0.04] dark:shadow-none ${tone.ring}`}>
      <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${tone.chip}`}>
        <InfoIcon className={`h-6 w-6 ${tone.icon}`} />
      </span>
      <div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">{heading}</h2>
        {body && <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">{body}</p>}
      </div>
      {canRetry && (
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
        >
          <RetryIcon className="h-4 w-4" /> {retryLabel}
        </button>
      )}
    </div>
  );
}
