// Pre-round briefing. Left column: reference reading (before-you-start, tips, voice-talk
// tips). Right rail: the action panel — what to expect + Start up top, then readiness,
// what's evaluated and tools. Both columns stretch to equal height. (The "Good to know"
// disclaimer lives in the interview room's left rail, not here.)
import { useEffect, useState } from "react";

import { useKokoroLoader } from "../../hooks/useKokoroLoader";
import { ROUND_BRIEFING } from "../../lib/roundBriefing";
import { STT_TIPS } from "../../lib/voiceTips";
import { questionCountLabel, ROUND_DESC, type RoundOut } from "../../lib/types";
import { CheckIcon, ClockIcon, EyeIcon, LockIcon, MicIcon, PlayIcon, StopwatchIcon } from "./icons";
import { ROUND_ICON, TYPE_LABEL } from "./roundMeta";

const EXAM_RULES = [
  "The round opens in fullscreen; leaving it is logged.",
  "Don't switch tabs or windows during the round.",
  "The timer runs on the server, even if you disconnect.",
  "You can finish only after 20% of the time has passed.",
];

// Rounds with a Monaco code editor → show the languages a candidate can pick from.
const CODING_TYPES = new Set(["oa", "dsa", "machine_coding"]);
const LANGUAGES = ["Python", "JavaScript", "Java", "C++", "Go"];
// Rounds where a discrete question count is meaningful to show up front. Conversational rounds
// (behavioral / HR / hiring / resume) flow naturally, so we don't pin a number on them.
const COUNTED_TYPES = new Set(["oa", "dsa", "machine_coding", "system_design"]);

function Card({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none ${className}`}
    >
      <h3 className="text-xs font-semibold uppercase tracking-widest text-gray-500">{title}</h3>
      <div className="mt-3">{children}</div>
    </div>
  );
}

// Small status chip with a coloured dot — used for the readiness checks.
function StatusPill({ tone, children }: { tone: "ok" | "warn" | "bad"; children: React.ReactNode }) {
  const styles = {
    ok: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    bad: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  }[tone];
  const dot = { ok: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-rose-500" }[tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${styles}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot} ${tone === "warn" ? "animate-pulse" : ""}`} />
      {children}
    </span>
  );
}

// One readiness check: icon + label on the left, status on the right, optional progress bar.
function ReadyTile({
  icon,
  label,
  required,
  status,
  progress,
}: {
  icon: React.ReactNode;
  label: string;
  required?: boolean;
  status: React.ReactNode;
  progress?: number; // 0-100 → renders a bar
}) {
  return (
    <div className="rounded-lg border border-black/5 bg-black/[0.02] p-2.5 dark:border-white/10 dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-500/10 text-amber-500">{icon}</span>
          {label}
          {required && <span className="text-rose-500">*</span>}
        </span>
        {status}
      </div>
      {progress !== undefined && (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500 transition-all duration-500"
            style={{ width: `${Math.max(6, progress)}%` }}
          />
        </div>
      )}
    </div>
  );
}

export default function RoundBriefing({
  round,
  locked = false,
  onStart,
  onSkip,
}: {
  round: RoundOut;
  locked?: boolean;
  onStart: () => void;
  onSkip: () => void;
}) {
  const b = ROUND_BRIEFING[round.type];
  const Icon = ROUND_ICON[round.type] ?? StopwatchIcon;
  const qLabel = COUNTED_TYPES.has(round.type) ? questionCountLabel(round.question_plan) : null;
  // For voice rounds, start downloading Kokoro now so it's ready by the time the round begins.
  const kokoro = useKokoroLoader(!!b?.voice);
  const [mic, setMic] = useState<"unknown" | "granted" | "denied">("unknown");
  const [confirmSkip, setConfirmSkip] = useState(false);

  useEffect(() => {
    if (!b?.voice || !navigator.permissions?.query) return;
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((p) => setMic(p.state === "granted" ? "granted" : p.state === "denied" ? "denied" : "unknown"))
      .catch(() => {});
  }, [b]);

  const enableMic = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      setMic("granted");
    } catch {
      setMic("denied");
    }
  };

  const needsMic = !!b?.voice;
  const micReady = mic === "granted";
  const startBlocked = locked || (needsMic && !micReady);

  return (
    <>
    <div className="mx-auto grid max-w-5xl items-stretch gap-5 lg:grid-cols-5">
      {/* ── LEFT: reference reading ────────────────────────────────────── */}
      <div className="flex flex-col gap-4 lg:col-span-3">
        {/* header */}
        <div className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
              <Icon className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white">{round.label}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-lg bg-black/5 px-2.5 py-1 text-xs font-semibold text-gray-700 dark:bg-white/10 dark:text-gray-300">
                  {TYPE_LABEL[round.type] ?? round.type}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 ring-1 ring-amber-500/20">
                  <ClockIcon className="h-3.5 w-3.5 text-amber-500" />
                  <span className="text-sm font-bold leading-none text-gray-900 dark:text-white">
                    {round.duration_minutes}
                  </span>
                  <span className="text-xs font-medium text-gray-500">min</span>
                </span>
                {qLabel && (
                  <span className="rounded-lg bg-black/5 px-2.5 py-1 text-xs font-semibold text-gray-700 dark:bg-white/10 dark:text-gray-300">
                    {qLabel}
                  </span>
                )}
              </div>
            </div>
          </div>
          {!b && <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">{ROUND_DESC[round.type] ?? ""}</p>}
        </div>

        {b && (() => {
          const isCoding = CODING_TYPES.has(round.type);
          return (
            <>
              {/* Voice rounds: how to talk so the transcription is accurate. */}
              {b.voice && (
                <Card title="Talking to the interviewer">
                  <ul className="grid gap-1.5 text-sm text-gray-600 sm:grid-cols-2 dark:text-gray-400">
                    {STT_TIPS.map((t) => (
                      <li key={t} className="flex items-start gap-2">
                        <MicIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                        {t}
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              {/* stacked full-width rows */}
              <Card title="Before you start">
                <ul className="space-y-1.5 text-sm text-gray-600 dark:text-gray-400">
                  {EXAM_RULES.map((r) => (
                    <li key={r}>• {r}</li>
                  ))}
                </ul>
              </Card>

              <Card title="Tips" className={isCoding ? "" : "flex-1"}>
                <ul className="space-y-1.5 text-sm text-gray-600 dark:text-gray-400">
                  {b.tips.map((t) => (
                    <li key={t}>💡 {t}</li>
                  ))}
                </ul>
              </Card>

              {/* coding rounds: an extra relevant row so the column fills to match the rail */}
              {isCoding && (
                <Card title="Languages you can use" className="flex-1">
                  <div className="flex flex-wrap gap-2">
                    {LANGUAGES.map((l) => (
                      <span
                        key={l}
                        className="rounded-lg bg-black/5 px-2.5 py-1 text-xs font-medium text-gray-700 dark:bg-white/10 dark:text-gray-300"
                      >
                        {l}
                      </span>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-gray-500">
                    Pick whichever you're fastest in — you can switch anytime from the editor.
                  </p>
                </Card>
              )}
            </>
          );
        })()}
      </div>

      {/* ── RIGHT: action panel ────────────────────────────────────────── */}
      <aside className="flex lg:col-span-2">
        <div className="flex w-full flex-1 flex-col overflow-hidden rounded-2xl border border-black/10 bg-white/80 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/[0.04]">
          <div className="border-b border-black/5 bg-gradient-to-br from-amber-500/[0.08] to-rose-500/[0.06] px-5 py-4 dark:border-white/10">
            <div className="text-xs font-semibold uppercase tracking-widest text-gray-500">Round at a glance</div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 shadow-sm ring-1 ring-black/5 dark:bg-white/10 dark:ring-white/10">
                <StopwatchIcon className="h-4 w-4 text-amber-500" />
                <span className="text-base font-bold leading-none text-gray-900 dark:text-white">
                  {round.duration_minutes}
                </span>
                <span className="text-xs font-medium text-gray-500">min</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300">
                <LockIcon className="h-3 w-3" />
                Exam mode
              </span>
              {qLabel && (
                <span className="inline-flex items-center rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-gray-700 shadow-sm ring-1 ring-black/5 dark:bg-white/10 dark:text-gray-300 dark:ring-white/10">
                  {qLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-4 p-5">
            {/* what to expect — sits right above the Start button */}
            {b && (
              <div className="flex gap-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-4">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <EyeIcon className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-amber-700 dark:text-amber-400">
                    What to expect
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                    {round.what_to_expect ?? b.format}
                  </p>
                </div>
              </div>
            )}

            {/* Start — top of the rail, just under the header + what-to-expect */}
            <div className="space-y-3">
              {locked && (
                <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <LockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Finish or skip the earlier rounds before starting this one.
                </p>
              )}
              {needsMic && !micReady && !locked && (
                <p className="flex items-start gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <MicIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {mic === "denied"
                    ? "Microphone is blocked. Allow it in your browser's site settings, then reload."
                    : "Live voice round — your microphone is required to start."}
                </p>
              )}
              <button
                onClick={onStart}
                disabled={startBlocked}
                title={needsMic && !micReady ? "Enable your microphone to start this round" : undefined}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-7 py-3 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Start round
              </button>
              {!locked && (
                <div className="text-center">
                  <button
                    onClick={() => setConfirmSkip(true)}
                    className="text-xs font-medium text-gray-400 underline-offset-2 transition hover:text-gray-600 hover:underline dark:text-gray-500 dark:hover:text-gray-300"
                  >
                    or skip this round
                  </button>
                </div>
              )}
            </div>

            {/* voice/mic readiness — keeps the Enable action near Start */}
            {b?.voice && (
              <div className="space-y-2.5 border-t border-black/5 pt-4 dark:border-white/10">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">Readiness</div>
                <ReadyTile
                  icon={<PlayIcon className="h-3.5 w-3.5" />}
                  label="Voice engine"
                  status={
                    kokoro.ready ? (
                      <StatusPill tone="ok">Ready</StatusPill>
                    ) : kokoro.status === "loading" ? (
                      <StatusPill tone="warn">Preparing {kokoro.progress}%</StatusPill>
                    ) : (
                      <StatusPill tone="warn">Browser voice</StatusPill>
                    )
                  }
                  progress={kokoro.status === "loading" ? kokoro.progress : undefined}
                />
                <ReadyTile
                  icon={<MicIcon className="h-3.5 w-3.5" />}
                  label="Microphone"
                  required
                  status={
                    mic === "granted" ? (
                      <StatusPill tone="ok">Granted</StatusPill>
                    ) : mic === "denied" ? (
                      <StatusPill tone="bad">Blocked</StatusPill>
                    ) : (
                      <button
                        onClick={enableMic}
                        className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 transition hover:bg-amber-500/25 dark:text-amber-400"
                      >
                        Enable
                      </button>
                    )
                  }
                />
              </div>
            )}

            {/* what's evaluated */}
            {b && (
              <div className="border-t border-black/5 pt-4 dark:border-white/10">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">What's evaluated</div>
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

            {/* tools */}
            {b && b.tools.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">Tools</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {b.tools.map((t) => (
                    <span key={t} className="rounded-lg bg-black/5 px-2.5 py-1 text-xs font-medium text-gray-700 dark:bg-white/10 dark:text-gray-300">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>

    {confirmSkip && (
      <div
        className="fixed inset-0 z-[78] flex items-center justify-center bg-black/70 p-4"
        onClick={() => setConfirmSkip(false)}
      >
        <div
          className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="text-xl font-bold">Skip this round?</h2>
          <ul className="mt-4 space-y-2 text-sm text-gray-600 dark:text-gray-300">
            <li>• This round is marked <strong className="text-gray-900 dark:text-white">skipped</strong> and <strong className="text-gray-900 dark:text-white">won't be scored</strong>.</li>
            <li>• It counts as a gap in your loop, just like passing on a round in a real interview.</li>
            <li>• Once skipped, you <strong className="text-gray-900 dark:text-white">can't reopen or redo</strong> it.</li>
          </ul>
          <div className="mt-6 flex justify-end gap-3">
            <button
              onClick={() => setConfirmSkip(false)}
              className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
            >
              Keep this round
            </button>
            <button
              onClick={() => {
                setConfirmSkip(false);
                onSkip();
              }}
              className="rounded-lg bg-rose-500/90 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-500"
            >
              Skip round
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
