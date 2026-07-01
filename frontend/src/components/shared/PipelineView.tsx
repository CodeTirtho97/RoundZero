// Round rail — a vertical timeline/stepper of the interview loop.
import type { RoundOut } from "../../lib/types";
import { CheckIcon, LockIcon } from "./icons";
import { ROUND_ICON, TYPE_LABEL } from "./roundMeta";

const TERMINAL = new Set(["completed", "skipped"]);

interface PipelineViewProps {
  rounds: RoundOut[];
  activeRoundId: string | null;
  onSelect: (round: RoundOut) => void;
}

function Node({ round, locked }: { round: RoundOut; locked: boolean }) {
  const Icon = ROUND_ICON[round.type];
  const base = "flex h-8 w-8 items-center justify-center rounded-full";
  if (round.status === "completed") {
    return (
      <span className={`${base} bg-emerald-500 text-white`}>
        <CheckIcon className="h-4 w-4" />
      </span>
    );
  }
  if (round.status === "in_progress") {
    return (
      <span className={`${base} bg-gradient-to-br from-amber-500 to-rose-500 text-white ring-4 ring-amber-500/20`}>
        {Icon ? <Icon className="h-4 w-4" /> : null}
      </span>
    );
  }
  if (round.status === "skipped") {
    return (
      <span className={`${base} bg-gray-200 text-gray-400 dark:bg-white/10 dark:text-gray-500`}>
        {Icon ? <Icon className="h-4 w-4" /> : null}
      </span>
    );
  }
  // pending, but locked behind earlier rounds
  if (locked) {
    return (
      <span className={`${base} border border-black/10 bg-white text-gray-300 dark:border-white/10 dark:bg-transparent dark:text-gray-600`}>
        <LockIcon className="h-4 w-4" />
      </span>
    );
  }
  // pending and ready to start (next eligible)
  return (
    <span className={`${base} border-2 border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400`}>
      {Icon ? <Icon className="h-4 w-4" /> : null}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "skipped") {
    return (
      <span className="shrink-0 rounded-full bg-gray-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Skipped
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
        Live
      </span>
    );
  }
  return null;
}

export default function PipelineView({ rounds, activeRoundId, onSelect }: PipelineViewProps) {
  const completed = rounds.filter((r) => r.status === "completed").length;
  const anyInProgress = rounds.some((r) => r.status === "in_progress");
  const firstActiveIdx = rounds.findIndex((r) => !TERMINAL.has(r.status));

  return (
    <div>
      <div className="mb-3 flex items-center justify-between px-1">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-gray-500">Rounds</h3>
        <span className="text-xs text-gray-500">{completed}/{rounds.length}</span>
      </div>

      <ol>
        {rounds.map((r, i) => {
          const active = r.id === activeRoundId;
          const last = i === rounds.length - 1;
          const locked = r.status === "pending" && (anyInProgress || i !== firstActiveIdx);
          return (
            <li key={r.id} className="relative flex gap-3">
              {!last && (
                <span className="absolute left-[15px] top-9 bottom-1 w-px bg-black/10 dark:bg-white/10" />
              )}
              <div className="relative z-10 pt-1">
                <Node round={r} locked={locked} />
              </div>
              <button
                onClick={() => onSelect(r)}
                className={`mb-2 flex-1 rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? "border-amber-500/40 bg-amber-500/10"
                    : "border-transparent hover:bg-black/5 dark:hover:bg-white/5"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-sm font-medium ${
                      r.status === "skipped" ? "text-gray-400 dark:text-gray-500" : "text-gray-900 dark:text-white"
                    }`}
                  >
                    {r.label}
                  </span>
                  {r.status === "completed" && r.score != null ? (
                    <span className="shrink-0 text-xs font-medium text-gray-500">
                      {r.score}/{r.max_score}
                    </span>
                  ) : (
                    <StatusBadge status={r.status} />
                  )}
                </div>
                <div className="text-xs text-gray-500">
                  {TYPE_LABEL[r.type] ?? r.type} — {r.duration_minutes}m
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
