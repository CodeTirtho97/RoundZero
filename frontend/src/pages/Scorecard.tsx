// Scorecard — a genuine, re-visitable report card. Three layers:
//   1. Hero verdict (score ring, verdict, at-a-glance stats).
//   2. Debrief — the cross-round narrative + prioritised focus areas + a "practice again" CTA.
//   3. Per-round report — a left rail to scan every round, and a detail pane with two tabs:
//      Assessment (summary, rubric breakdown, strengths/gaps, what a strong answer looked like)
//      and Transcript (the receipts: the actual conversation + submitted code).
// Scoring + synthesis run lazily on the server, so the first load can take a few seconds.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import AppShell from "../components/shared/AppShell";
import ErrorState from "../components/shared/ErrorState";
import {
  ArrowRightIcon,
  ChartIcon,
  ChatIcon,
  CheckIcon,
  CodeIcon,
  RetryIcon,
  TargetIcon,
} from "../components/shared/icons";
import { ROUND_ICON, TYPE_LABEL } from "../components/shared/roundMeta";
import { getScorecard } from "../lib/sessions";
import type { RoundScoreView, Scorecard as ScorecardData } from "../lib/types";

const VERDICT: Record<string, [string, string]> = {
  strong_hire: ["Strong Hire", "emerald"],
  hire: ["Hire", "emerald"],
  lean_hire: ["Lean Hire", "amber"],
  no_hire: ["No Hire", "rose"],
};

const TONE: Record<string, string> = {
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  gray: "bg-gray-500/15 text-gray-600 dark:text-gray-300",
};

const band = (v: number) => (v >= 65 ? "emerald" : v >= 50 ? "amber" : "rose");
const scoreBar = (v: number) =>
  v >= 65 ? "from-emerald-500 to-teal-500" : v >= 50 ? "from-amber-500 to-orange-500" : "from-rose-500 to-rose-600";
const ringTone: Record<string, string> = {
  emerald: "text-emerald-500",
  amber: "text-amber-500",
  rose: "text-rose-500",
  gray: "text-gray-300 dark:text-gray-600",
};
const heroGlow: Record<string, string> = {
  emerald: "bg-emerald-500/20",
  amber: "bg-amber-500/20",
  rose: "bg-rose-500/20",
  gray: "bg-gray-400/10",
};
const scoreText: Record<string, string> = {
  emerald: "text-emerald-600 dark:text-emerald-400",
  amber: "text-amber-600 dark:text-amber-400",
  rose: "text-rose-600 dark:text-rose-400",
  gray: "text-gray-900 dark:text-white",
};

function VerdictPill({ verdict, large = false }: { verdict: string | null; large?: boolean }) {
  if (!verdict) return null;
  const [label, tone] = VERDICT[verdict] ?? [verdict.replace(/_/g, " "), "gray"];
  return (
    <span
      className={`inline-flex items-center rounded-full font-semibold ${TONE[tone]} ${
        large ? "px-3 py-1 text-sm" : "px-2.5 py-0.5 text-xs"
      }`}
    >
      {label}
    </span>
  );
}

function SectionHeading({
  label,
  tone = "brand",
  icon: Icon,
}: {
  label: string;
  tone?: "brand" | "emerald" | "amber" | "sky";
  icon?: (p: { className?: string }) => JSX.Element;
}) {
  const bar =
    tone === "emerald"
      ? "bg-emerald-500"
      : tone === "amber"
        ? "bg-amber-500"
        : tone === "sky"
          ? "bg-sky-500"
          : "bg-gradient-to-b from-amber-500 to-rose-500";
  const text =
    tone === "emerald"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-400"
        : tone === "sky"
          ? "text-sky-600 dark:text-sky-400"
          : "text-gray-600 dark:text-gray-300";
  return (
    <div className="flex items-center gap-2.5">
      <span className={`h-4 w-1 rounded-full ${bar}`} />
      {Icon && <Icon className={`h-3.5 w-3.5 ${text}`} />}
      <span className={`text-xs font-bold uppercase tracking-[0.18em] ${text}`}>{label}</span>
    </div>
  );
}

function ScoreRing({ value, size = 132, stroke = 11 }: { value: number | null; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const pct = value ?? 0;
  const tone = value == null ? "gray" : band(value);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className={`-rotate-90 ${ringTone[tone]}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-black/[0.07] dark:stroke-white/10" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          stroke="currentColor"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ - (pct / 100) * circ}
          className="transition-[stroke-dashoffset] duration-1000 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-4xl font-bold leading-none ${scoreText[tone]}`}>{value ?? "—"}</span>
        <span className="mt-1 text-[10px] font-medium uppercase tracking-widest text-gray-400">/ 100</span>
      </div>
    </div>
  );
}

// Cross-round debrief: the narrative + prioritised focus areas + a "practice again" CTA. This is
// the part a returning candidate reads first — what the loop added up to and what to fix next.
function DebriefCard({ synthesis, focusAreas, onPractice }: { synthesis: string; focusAreas: string[]; onPractice: () => void }) {
  return (
    <div className="mt-6 grid gap-5 rounded-3xl border border-black/10 bg-white p-7 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none lg:grid-cols-[1fr_320px]">
      <div>
        <SectionHeading label="Your debrief" icon={ChartIcon} />
        <p className="mt-3 text-[15px] leading-relaxed text-gray-700 dark:text-gray-300">{synthesis}</p>
      </div>
      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] p-5 dark:border-amber-400/20">
        <SectionHeading label="Focus next" tone="amber" icon={TargetIcon} />
        {focusAreas.length > 0 ? (
          <ol className="mt-3 space-y-2.5">
            {focusAreas.map((f, i) => (
              <li key={f} className="flex gap-2.5 text-sm text-gray-700 dark:text-gray-300">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  {i + 1}
                </span>
                {f}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-3 text-sm text-gray-500">Complete more rounds for targeted guidance.</p>
        )}
        <button
          onClick={onPractice}
          className="group mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-amber-600 hover:to-orange-600"
        >
          Practice again
          <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
    </div>
  );
}

function RoundRow({ r, active, onSelect }: { r: RoundScoreView; active: boolean; onSelect: () => void }) {
  const Icon = ROUND_ICON[r.type];
  const tone = r.scored && r.overall != null ? band(r.overall) : "gray";
  return (
    <button
      onClick={onSelect}
      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
        active
          ? "border-amber-500/40 bg-amber-500/[0.07] dark:border-amber-400/30"
          : "border-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
      }`}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TONE[tone]}`}>
        {Icon ? <Icon className="h-4 w-4" /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-gray-900 dark:text-white">{r.label}</div>
        {r.scored && r.overall != null ? (
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            <div className={`h-full rounded-full bg-gradient-to-r ${scoreBar(r.overall)}`} style={{ width: `${r.overall}%` }} />
          </div>
        ) : (
          <div className="text-xs text-gray-400">{TYPE_LABEL[r.type] ?? r.type}</div>
        )}
      </div>
      {r.scored && r.overall != null ? (
        <span className={`shrink-0 text-sm font-bold ${scoreText[band(r.overall)]}`}>{r.overall}</span>
      ) : (
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
          {r.status === "skipped" ? "Skipped" : "—"}
        </span>
      )}
    </button>
  );
}

// The receipts: the candidate's submitted code (+ auto-test result) and the round's conversation.
function Receipts({ r }: { r: RoundScoreView }) {
  if (!r.code && r.transcript.length === 0) {
    return <p className="mt-5 text-sm text-gray-500">No transcript or code was captured for this round.</p>;
  }
  return (
    <div className="mt-5 space-y-6">
      {r.code && (
        <div>
          <div className="flex items-center justify-between">
            <SectionHeading label={`Code — ${r.code.language}`} tone="sky" icon={CodeIcon} />
            {r.code.total != null && (
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[r.code.passed && r.code.passed === r.code.total ? "emerald" : "amber"]}`}>
                {r.code.passed ?? 0}/{r.code.total} tests
              </span>
            )}
          </div>
          <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-black/10 bg-gray-50 p-4 text-xs leading-relaxed text-gray-800 dark:border-white/10 dark:bg-black/40 dark:text-gray-200">
            <code>{r.code.code}</code>
          </pre>
        </div>
      )}
      {r.transcript.length > 0 && (
        <div>
          <SectionHeading label="Transcript" tone="sky" icon={ChatIcon} />
          <div className="mt-3 space-y-3">
            {r.transcript.map((t, i) => {
              const isCandidate = t.speaker === "candidate";
              return (
                <div key={i} className={`flex flex-col ${isCandidate ? "items-end" : "items-start"}`}>
                  <span className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    {isCandidate ? "You" : "Interviewer"}
                  </span>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      isCandidate
                        ? "bg-amber-500/10 text-gray-800 dark:text-gray-100"
                        : "bg-black/[0.04] text-gray-700 dark:bg-white/[0.06] dark:text-gray-300"
                    }`}
                  >
                    {t.content}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Assessment({ r }: { r: RoundScoreView }) {
  return (
    <>
      {r.summary && <p className="mt-5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{r.summary}</p>}

      {r.criteria.length > 0 && (
        <div className="mt-6">
          <SectionHeading label="Breakdown" icon={ChartIcon} />
          <div className="mt-3 space-y-3">
            {r.criteria.map((c) => (
              <div key={c.name}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-gray-700 dark:text-gray-300">{c.name}</span>
                  <span className="font-semibold text-gray-500">{c.score}/10</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                  <div className={`h-full rounded-full bg-gradient-to-r ${scoreBar(c.score * 10)}`} style={{ width: `${c.score * 10}%` }} />
                </div>
                {c.comment && <p className="mt-1 text-xs text-gray-500">{c.comment}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {(r.strengths.length > 0 || r.improvements.length > 0) && (
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {r.strengths.length > 0 && (
            <div>
              <SectionHeading label="Strengths" tone="emerald" />
              <ul className="mt-2 space-y-1.5 text-sm text-gray-600 dark:text-gray-400">
                {r.strengths.map((s) => (
                  <li key={s} className="flex items-start gap-1.5">
                    <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" /> {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.improvements.length > 0 && (
            <div>
              <SectionHeading label="Work on" tone="amber" />
              <ul className="mt-2 space-y-1.5 text-sm text-gray-600 dark:text-gray-400">
                {r.improvements.map((s) => (
                  <li key={s} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-500" /> {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {r.ideal_answer && (
        <div className="mt-6 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.05] p-4 dark:border-emerald-400/20">
          <SectionHeading label="What a strong answer looked like" tone="emerald" icon={TargetIcon} />
          <p className="mt-2.5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{r.ideal_answer}</p>
        </div>
      )}
    </>
  );
}

// One coding problem from a multi-question OA — title, hidden-test outcome, collapsible code.
function OaCodingCard({ c, index }: { c: NonNullable<RoundScoreView["oa"]>["coding"][number]; index: number }) {
  const total = c.total ?? 0;
  const passed = c.passed ?? 0;
  const tone = c.total == null ? "gray" : total && passed === total ? "emerald" : passed > 0 ? "amber" : "rose";
  return (
    <details className="group overflow-hidden rounded-xl border border-black/10 bg-white dark:border-white/10 dark:bg-white/[0.03]">
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
          <span className="text-gray-400">Q{index}</span>
          <span className="truncate">{c.title}</span>
          {c.language && <span className="shrink-0 rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-white/10">{c.language}</span>}
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[tone]}`}>
          {c.total == null ? "not attempted" : `${passed}/${total} tests`}
        </span>
      </summary>
      <pre className="max-h-72 overflow-auto border-t border-black/5 bg-gray-50 p-3 text-xs leading-relaxed text-gray-800 dark:border-white/10 dark:bg-black/40 dark:text-gray-200">
        <code>{c.code || "— no code submitted —"}</code>
      </pre>
    </details>
  );
}

// One MCQ from an OA — stem, the answer key (revealed), the candidate's pick, and the explanation.
function OaMcqCard({ m, index }: { m: NonNullable<RoundScoreView["oa"]>["mcq"][number]; index: number }) {
  const status = m.correct ? "emerald" : m.selected_index == null ? "gray" : "rose";
  const statusLabel = m.correct ? "Correct" : m.selected_index == null ? "Skipped" : "Incorrect";
  return (
    <div className="rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold text-gray-400">Q{index} — MCQ{m.category ? ` (${m.category.replace(/_/g, " ")})` : ""}</span>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status]}`}>{statusLabel}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap font-mono text-xs leading-relaxed text-gray-800 dark:text-gray-100">{m.question}</p>
      <ul className="mt-3 space-y-1.5">
        {m.options.map((opt, i) => {
          const isCorrect = i === m.correct_index;
          const isPicked = i === m.selected_index;
          const cls = isCorrect
            ? "border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-800 dark:text-emerald-200"
            : isPicked
              ? "border-rose-500/40 bg-rose-500/[0.08] text-rose-800 dark:text-rose-200"
              : "border-black/5 text-gray-600 dark:border-white/5 dark:text-gray-400";
          return (
            <li key={i} className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${cls}`}>
              <span className="font-bold">{String.fromCharCode(65 + i)}</span>
              <span className="whitespace-pre-wrap">{opt}</span>
              {isCorrect && <span className="ml-auto shrink-0 text-[10px] font-semibold uppercase">✓ answer</span>}
              {isPicked && !isCorrect && <span className="ml-auto shrink-0 text-[10px] font-semibold uppercase">your pick</span>}
            </li>
          );
        })}
      </ul>
      {m.explanation && <p className="mt-2.5 text-xs italic text-gray-500">{m.explanation}</p>}
    </div>
  );
}

function OaItems({ oa }: { oa: NonNullable<RoundScoreView["oa"]> }) {
  return (
    <div className="mt-5 space-y-6">
      {oa.coding.length > 0 && (
        <div>
          <SectionHeading label="Coding" tone="sky" icon={CodeIcon} />
          <div className="mt-3 space-y-2.5">
            {oa.coding.map((c, i) => <OaCodingCard key={i} c={c} index={i + 1} />)}
          </div>
        </div>
      )}
      {oa.mcq.length > 0 && (
        <div>
          <SectionHeading label="Multiple choice" tone="sky" icon={ChatIcon} />
          <div className="mt-3 space-y-2.5">
            {oa.mcq.map((m, i) => <OaMcqCard key={i} m={m} index={i + 1} />)}
          </div>
        </div>
      )}
    </div>
  );
}

function RoundDetail({ r }: { r: RoundScoreView }) {
  const Icon = ROUND_ICON[r.type];
  const hasOa = !!r.oa && (r.oa.coding.length > 0 || r.oa.mcq.length > 0);
  const hasReceipts = hasOa || !!r.code || r.transcript.length > 0;
  const [tab, setTab] = useState<"assessment" | "transcript">("assessment");
  const isRetryable = !r.scored && (r.note?.includes("reload") ?? false);

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          {Icon && (
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/[0.04] text-gray-500 dark:bg-white/5 dark:text-gray-300">
              <Icon className="h-5 w-5" />
            </span>
          )}
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{r.label}</h2>
            <div className="text-xs uppercase tracking-widest text-gray-400">{TYPE_LABEL[r.type] ?? r.type}</div>
          </div>
        </div>
        {r.scored && r.overall != null && (
          <div className="flex items-center gap-2.5">
            <VerdictPill verdict={r.verdict} />
            <div className="shrink-0 text-2xl font-bold">
              <span className={scoreText[band(r.overall)]}>{r.overall}</span>
              <span className="text-sm font-medium text-gray-400">/100</span>
            </div>
          </div>
        )}
      </div>

      {!r.scored || r.overall == null ? (
        <div
          className={`mt-6 flex items-start gap-2.5 rounded-xl p-4 text-sm ${
            isRetryable ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-black/[0.03] text-gray-500 dark:bg-white/5"
          }`}
        >
          {isRetryable && <RetryIcon className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{r.note ?? (r.status === "skipped" ? "This round was skipped." : "This round hasn't been scored yet.")}</span>
        </div>
      ) : (
        <>
          {hasReceipts && (
            <div className="mt-5 inline-flex rounded-xl bg-black/[0.04] p-1 dark:bg-white/[0.06]">
              {([
                ["assessment", "Assessment"],
                ["transcript", hasOa ? "Items" : "Transcript"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    tab === key
                      ? "bg-white text-gray-900 shadow-sm dark:bg-white/10 dark:text-white"
                      : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {tab === "transcript" && hasReceipts ? (
            hasOa ? <OaItems oa={r.oa!} /> : <Receipts r={r} />
          ) : (
            <Assessment r={r} />
          )}
        </>
      )}
    </div>
  );
}

export default function Scorecard() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<ScorecardData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!sessionId) return;
    setError(null);
    setData(null);
    getScorecard(sessionId).then(setData).catch(setError);
  }, [sessionId]);

  useEffect(() => {
    load();
  }, [load]);

  // Default-select the first scored round (or the first round) once data arrives.
  useEffect(() => {
    if (data && selected == null && data.rounds.length > 0) {
      setSelected((data.rounds.find((r) => r.scored) ?? data.rounds[0]).id);
    }
  }, [data, selected]);

  const stats = useMemo(() => {
    const scored = (data?.rounds ?? []).filter((r) => r.scored && r.overall != null);
    const best = scored.reduce<RoundScoreView | null>((a, r) => (a && a.overall! >= r.overall! ? a : r), null);
    return { scoredCount: scored.length, best };
  }, [data]);

  const active = data?.rounds.find((r) => r.id === selected) ?? null;

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-6">
          <button
            onClick={() => navigate("/dashboard")}
            className="group inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 underline-offset-4 transition hover:text-amber-600 hover:underline dark:text-gray-400 dark:hover:text-amber-400"
          >
            <ArrowRightIcon className="h-4 w-4 rotate-180 transition-transform group-hover:-translate-x-0.5" />
            Return to Dashboard
          </button>
        </div>
        {error != null ? (
          <div className="py-16">
            <ErrorState error={error} onRetry={load} retryLabel="Reload scorecard" />
          </div>
        ) : !data ? (
          <div className="flex flex-col items-center gap-4 py-20 text-center">
            <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-amber-500/25 border-t-amber-500" />
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">Scoring your interview…</p>
              <p className="mt-1 text-sm text-gray-500">Reviewing each round and writing your debrief. This can take a few seconds.</p>
            </div>
          </div>
        ) : (
          <>
            {/* hero verdict */}
            <div className="relative flex flex-col gap-7 overflow-hidden rounded-3xl border border-black/10 bg-white p-7 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none lg:flex-row lg:items-center lg:justify-between">
              <div
                aria-hidden
                className={`pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full blur-3xl ${
                  heroGlow[data.overall != null ? band(data.overall) : "gray"]
                }`}
              />
              <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:gap-7">
                <ScoreRing value={data.overall} />
                <div className="min-w-0 text-center sm:text-left">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">Interview Scorecard</p>
                  <h1 className="mt-1 text-3xl font-bold tracking-tight text-gray-900 dark:text-white">{data.company_name}</h1>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE.gray}`}>{data.level.toUpperCase()}</span>
                    {data.verdict ? (
                      <VerdictPill verdict={data.verdict} large />
                    ) : (
                      <span className="text-sm text-gray-500">Awaiting scoreable rounds</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="relative flex w-full flex-wrap items-stretch justify-center gap-3 lg:w-auto lg:flex-nowrap lg:justify-end">
                {[
                  { label: "Completed", value: `${data.completed_rounds}/${data.total_rounds}`, grow: false },
                  { label: "Scored", value: String(stats.scoredCount), grow: false },
                  { label: "Best round", value: stats.best?.label ?? "—", grow: true },
                ].map((t) => (
                  <div
                    key={t.label}
                    className={`rounded-xl border border-black/5 bg-black/[0.02] px-4 py-3 text-center dark:border-white/10 dark:bg-white/5 sm:text-left ${
                      t.grow ? "min-w-0 flex-1 lg:max-w-[15rem]" : "shrink-0"
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">{t.label}</div>
                    <div className={`mt-1 text-lg font-bold text-gray-900 dark:text-white ${t.grow ? "truncate" : ""}`}>{t.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* cross-round debrief */}
            {data.synthesis && (
              <DebriefCard synthesis={data.synthesis} focusAreas={data.focus_areas} onPractice={() => navigate("/setup")} />
            )}

            {/* per-round report (master–detail) */}
            <div className="mt-6 grid gap-5 lg:grid-cols-[300px_1fr]">
              <nav className="space-y-1 lg:sticky lg:top-6 lg:self-start" aria-label="Rounds">
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-gray-400">Rounds</div>
                {data.rounds.map((r) => (
                  <RoundRow key={r.id} r={r} active={r.id === selected} onSelect={() => setSelected(r.id)} />
                ))}
              </nav>

              <div className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
                {active ? <RoundDetail key={active.id} r={active} /> : <p className="text-sm text-gray-500">Select a round to see its breakdown.</p>}
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
