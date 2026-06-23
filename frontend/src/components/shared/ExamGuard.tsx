// Wraps a live round: shows a violation banner and a blocking "return to
// fullscreen" overlay when the candidate leaves fullscreen or switches tabs.
import type { ReactNode } from "react";

import { useExamMode } from "../../hooks/useExamMode";
import { EXAM_MODE_ENFORCED } from "../../lib/constants";

export default function ExamGuard({ children }: { children: ReactNode }) {
  // proctoring only runs in production; dev testing is unobstructed
  const { violations, outOfBounds, enterFullscreen } = useExamMode(EXAM_MODE_ENFORCED);

  if (!EXAM_MODE_ENFORCED) return <>{children}</>;

  return (
    <div className="relative">
      {violations > 0 && (
        <div className="mb-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400">
          ⚠️ Exam mode: {violations} focus violation{violations > 1 ? "s" : ""} logged. Stay in
          fullscreen and don't switch tabs.
        </div>
      )}

      {children}

      {outOfBounds && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-gray-950/95 p-6 text-center text-white backdrop-blur">
          <h2 className="text-2xl font-bold">Stay in the interview</h2>
          <p className="max-w-md text-gray-300">
            You left fullscreen or switched away. Your timer keeps running, so return to fullscreen to
            continue your round.
          </p>
          <p className="text-sm text-rose-400">
            {violations} violation{violations !== 1 ? "s" : ""} logged
          </p>
          <button
            onClick={enterFullscreen}
            className="rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-3 font-semibold shadow-lg shadow-rose-500/25 transition hover:brightness-110"
          >
            Return to fullscreen
          </button>
        </div>
      )}
    </div>
  );
}
