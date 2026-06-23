// Scorecard — report-style dashboard: a hero verdict with score ring, a left rail to
// scan every round at a glance, and a detail pane for the selected round.
// Scoring runs lazily on the server (first load can take a few seconds).
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import AppShell from "../components/shared/AppShell";
import { ArrowRightIcon, CheckIcon } from "../components/shared/icons";
import { ROUND_ICON, TYPE_LABEL } from "../components/shared/roundMeta";
import { apiErrorMessage } from "../lib/api";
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

function SectionHeading({ label, tone = "brand" }: { label: string; tone?: "brand" | "emerald" | "amber" }) {
  const bar =
    tone === "emerald" ? "bg-emerald-500" : tone === "amber" ? "bg-amber-500" : "bg-gradient-to-b from-amber-500 to-rose-500";
  const text =
    tone === "emerald"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-400"
        : "text-gray-600 dark:text-gray-300";
  return (
    <div className="flex items-center gap-2.5">
      <span className={`h-4 w-1 rounded-full ${bar}`} />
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

function RoundDetail({ r }: { r: RoundScoreView }) {
  const Icon = ROUND_ICON[r.type];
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
          <div className="shrink-0 text-2xl font-bold">
            <span className={scoreText[band(r.overall)]}>{r.overall}</span>
            <span className="text-sm font-medium text-gray-400">/100</span>
          </div>
        )}
      </div>

      {!r.scored || r.overall == null ? (
        <p className="mt-6 rounded-xl bg-black/[0.03] p-4 text-sm text-gray-500 dark:bg-white/5">
          {r.note ?? (r.status === "skipped" ? "This round was skipped." : "This round hasn't been scored yet.")}
        </p>
      ) : (
        <>
          {r.summary && (
            <p className="mt-5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{r.summary}</p>
          )}

          {r.criteria.length > 0 && (
            <div className="mt-6">
              <SectionHeading label="Breakdown" />
              <div className="mt-3 space-y-3">
                {r.criteria.map((c) => (
                  <div key={c.name}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-gray-700 dark:text-gray-300">{c.name}</span>
                      <span className="font-semibold text-gray-500">{c.score}/10</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${scoreBar(c.score * 10)}`}
                        style={{ width: `${c.score * 10}%` }}
                      />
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
        </>
      )}
    </div>
  );
}

export default function Scorecard() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<ScorecardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    getScorecard(sessionId).then(setData).catch((e) => setError(apiErrorMessage(e)));
  }, [sessionId]);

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
        {error ? (
          <p className="text-rose-500">{error}</p>
        ) : !data ? (
          <div className="flex flex-col items-center gap-4 py-20 text-center">
            <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-amber-500/25 border-t-amber-500" />
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">Scoring your interview…</p>
              <p className="mt-1 text-sm text-gray-500">Reviewing each round. This can take a few seconds.</p>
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
                  <h1 className="mt-1 text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
                    {data.company_name}
                  </h1>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE.gray}`}>
                      {data.level.toUpperCase()}
                    </span>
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
                    <div className={`mt-1 text-lg font-bold text-gray-900 dark:text-white ${t.grow ? "truncate" : ""}`}>
                      {t.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* master–detail */}
            <div className="mt-6 grid gap-5 lg:grid-cols-[300px_1fr]">
              <nav className="space-y-1 lg:sticky lg:top-6 lg:self-start" aria-label="Rounds">
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-gray-400">
                  Rounds
                </div>
                {data.rounds.map((r) => (
                  <RoundRow key={r.id} r={r} active={r.id === selected} onSelect={() => setSelected(r.id)} />
                ))}
              </nav>

              <div className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
                {active ? (
                  <RoundDetail r={active} />
                ) : (
                  <p className="text-sm text-gray-500">Select a round to see its breakdown.</p>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
