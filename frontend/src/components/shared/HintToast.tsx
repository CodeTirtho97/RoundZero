// Centered, auto-dismissing "nudge from your interviewer" toast. Shared by the live
// coding/whiteboard rounds (DSA, System Design) so the hint UX is identical.
import { useEffect } from "react";

import { XIcon } from "./icons";

export interface Toast {
  id: number;
  text: string;
}

export function HintToast({ toast, onClose }: { toast: Toast | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [toast, onClose]);

  if (!toast) return null;
  return (
    // centered over the page so it's clearly visible; the wrapper ignores pointer events
    // so the candidate can keep working underneath.
    <div className="pointer-events-none fixed inset-0 z-[75] flex items-center justify-center p-6">
      <div
        key={toast.id}
        className="animate-toast-in pointer-events-auto flex max-w-md items-start gap-3 rounded-2xl border border-amber-500/40 bg-white p-5 shadow-2xl shadow-amber-500/20 dark:bg-gray-900"
      >
        <span className="text-xl leading-none">💡</span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
            A nudge from your interviewer
          </div>
          <p className="mt-1 text-sm leading-relaxed text-gray-800 dark:text-gray-100">{toast.text}</p>
        </div>
        <button
          onClick={onClose}
          aria-label="Dismiss"
          className="shrink-0 text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
