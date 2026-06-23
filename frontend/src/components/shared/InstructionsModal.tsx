// In-round instructions & hints — opened from the immersive round navbar.
// Pulls round-specific content from ROUND_BRIEFING; closed via the X / Got it button.
import { ROUND_BRIEFING } from "../../lib/roundBriefing";
import { ROUND_DESC } from "../../lib/types";
import { CheckIcon, XIcon } from "./icons";
import { ROUND_ICON, TYPE_LABEL } from "./roundMeta";

interface InstructionsModalProps {
  roundType: string;
  roundLabel: string;
  onClose: () => void;
}

export default function InstructionsModal({ roundType, roundLabel, onClose }: InstructionsModalProps) {
  const b = ROUND_BRIEFING[roundType];
  const Icon = ROUND_ICON[roundType];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="scrollbar-thin max-h-[85vh] w-full max-w-lg overflow-auto rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            {Icon && (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
                <Icon className="h-5 w-5" />
              </span>
            )}
            <div>
              <h2 className="text-lg font-bold">{roundLabel}</h2>
              <div className="text-xs font-medium text-gray-500">{TYPE_LABEL[roundType] ?? roundType}</div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close instructions"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/10 text-gray-500 transition hover:bg-black/5 dark:border-white/15 dark:text-gray-300 dark:hover:bg-white/10"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {/* instructions */}
        <div className="mt-5">
          <h3 className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">Instructions</h3>
          <p className="mt-2 text-sm leading-relaxed text-gray-700 dark:text-gray-300">
            {b?.format ?? ROUND_DESC[roundType] ?? ""}
          </p>
        </div>

        {/* what's evaluated */}
        {b && b.evaluated.length > 0 && (
          <div className="mt-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">What's evaluated</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
              {b.evaluated.map((e) => (
                <li key={e} className="flex items-center gap-2">
                  <CheckIcon className="h-4 w-4 shrink-0 text-amber-500" />
                  {e}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* hints */}
        {b && b.tips.length > 0 && (
          <div className="mt-5 rounded-xl bg-amber-500/[0.08] p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-widest text-amber-700 dark:text-amber-400">
              Hints
            </h3>
            <ul className="mt-2 space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
              {b.tips.map((t) => (
                <li key={t}>💡 {t}</li>
              ))}
            </ul>
          </div>
        )}

        <button
          onClick={onClose}
          className="mt-6 w-full rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
