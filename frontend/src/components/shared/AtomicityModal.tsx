// Full-screen disclaimer shown before a round starts.
// Mirrors the product rule: once started, a round must be finished in one sitting.
import type { ComponentType, SVGProps } from "react";

import { ClockIcon, LockIcon, PlayIcon, RetryIcon } from "./icons";

function Rule({ Icon, children }: { Icon: ComponentType<SVGProps<SVGSVGElement>>; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
        <Icon className="h-4 w-4" />
      </span>
      <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{children}</p>
    </div>
  );
}

interface AtomicityModalProps {
  roundLabel: string;
  durationMinutes: number;
  onConfirm: () => void;
  onCancel: () => void;
  starting?: boolean;
  /** Shown while `starting` — e.g. the neural-voice download progress before the timer starts. */
  statusText?: string;
}

export default function AtomicityModal({
  roundLabel,
  durationMinutes,
  onConfirm,
  onCancel,
  starting = false,
  statusText,
}: AtomicityModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white">
        {starting ? (
          // Dedicated loading screen while we set up (and warm the neural voice) before the timer.
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <span className="relative flex h-14 w-14 items-center justify-center">
              <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-amber-500/25 border-t-amber-500" />
              <span className="h-9 w-9 rounded-full bg-gradient-to-br from-amber-500 to-rose-500 opacity-80" />
            </span>
            <div>
              <p className="text-base font-semibold text-gray-900 dark:text-white">
                {statusText ?? "Starting the round…"}
              </p>
              <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-gray-500">
                Setting up your interview room. The first time, the voice model downloads once
                (~a minute); after that it's instant.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
                <PlayIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-bold leading-tight">Start this round?</h2>
                <p className="truncate text-sm text-gray-500">{roundLabel}</p>
              </div>
            </div>

            <div className="mt-5 space-y-3 border-t border-black/5 pt-5 dark:border-white/10">
              <Rule Icon={ClockIcon}>
                The timer runs server-side for{" "}
                <strong className="text-gray-900 dark:text-white">{durationMinutes} minutes</strong> and keeps
                going even if you disconnect.
              </Rule>
              <Rule Icon={LockIcon}>
                Once started, the round{" "}
                <strong className="text-gray-900 dark:text-white">must be finished in this sitting</strong>.
                Completed rounds are locked.
              </Rule>
              <Rule Icon={RetryIcon}>You continue regardless of performance, just like a real loop.</Rule>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={onCancel}
                className="rounded-lg px-4 py-2 text-sm font-medium text-gray-500 transition hover:text-gray-800 dark:hover:text-gray-200"
              >
                Not yet
              </button>
              <button
                onClick={onConfirm}
                className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2 text-sm font-medium text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
              >
                <PlayIcon className="h-4 w-4" />
                Start round
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
