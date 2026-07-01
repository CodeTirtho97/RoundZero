// Dashboard — first-time welcome + returning overview (stats, usage, sessions, delete).
import { useCallback, useEffect, useState, type ComponentType, type SVGProps } from "react";
import { useNavigate } from "react-router-dom";

import AppShell from "../components/shared/AppShell";
import ErrorState from "../components/shared/ErrorState";
import { LogoMark } from "../components/shared/Logo";
import {
  ArrowRightIcon,
  ChartIcon,
  CodeIcon,
  FileIcon,
  LayersIcon,
  MicIcon,
  NetworkIcon,
  StopwatchIcon,
  TargetIcon,
  TrashIcon,
  UsersIcon,
} from "../components/shared/icons";
import { logoUrl } from "../lib/constants";
import { deleteSession, getCompanies, getDashboardStats, getUsage, listSessions } from "../lib/sessions";
import type { CompanyListItem, CriterionTrend, RoundReadiness, SessionListItem, Usage } from "../lib/types";
import { useAuthStore } from "../store/authStore";

const STATUS: Record<string, [string, string]> = {
  pending: ["Not started", "bg-gray-500/15 text-gray-500"],
  in_progress: ["In progress", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
  completed: ["Completed", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
};

const CARD =
  "group relative cursor-pointer overflow-hidden rounded-2xl border border-black/10 bg-white p-5 shadow-sm transition duration-300 hover:-translate-y-1 hover:border-amber-500/40 hover:shadow-lg dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none";

// Map a 0-100 session score onto the same verdict bands the scorecard uses, so a
// completed card reads at a glance (a chip + a coloured left edge) instead of a
// uniform "Completed" pill.
function verdictFor(score: number): { label: string; bar: string; chip: string } {
  if (score >= 80) return { label: "Strong Hire", bar: "bg-emerald-500", chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (score >= 65) return { label: "Hire", bar: "bg-emerald-500", chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (score >= 50) return { label: "Lean Hire", bar: "bg-amber-500", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
  return { label: "No Hire", bar: "bg-rose-500", chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300" };
}

function StatTile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
      <div className="text-3xl font-bold text-gray-900 dark:text-white">{value}</div>
      <div className="mt-1 text-sm text-gray-500">{label}</div>
    </div>
  );
}

const ROUND_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  oa: StopwatchIcon,
  dsa: CodeIcon,
  system_design: NetworkIcon,
  machine_coding: LayersIcon,
  technical_resume: FileIcon,
  behavioral: UsersIcon,
  hiring_manager: UsersIcon,
  hr: UsersIcon,
};

const ROUND_NAME: Record<string, string> = {
  oa: "Online Assessment",
  dsa: "DSA",
  system_design: "System Design",
  machine_coding: "Machine Coding",
  technical_resume: "Technical + Resume",
  behavioral: "Behavioral",
  hiring_manager: "Hiring Manager",
  hr: "HR",
};

function SessionCard({ s, onDelete }: { s: SessionListItem; onDelete: (s: SessionListItem) => void }) {
  const navigate = useNavigate();
  const done = s.status === "completed";
  const pct = s.total_rounds ? Math.round((s.completed_rounds / s.total_rounds) * 100) : 0;
  const [label, cls] = STATUS[s.status] ?? STATUS.pending;
  const NextIcon = (s.next_round_type && ROUND_ICON[s.next_round_type]) || ArrowRightIcon;
  const verdict = done && s.total_score != null ? verdictFor(s.total_score) : null;
  const go = () => navigate(done ? `/scorecard/${s.id}` : `/interview/${s.id}`);

  return (
    <div className={CARD} onClick={go} role="button" tabIndex={0}>
      {verdict && <span className={`absolute inset-y-0 left-0 w-1 ${verdict.bar}`} />}
      {/* header */}
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white p-1.5 ring-1 ring-black/5">
          <img
            src={logoUrl(s.company_logo, 64)}
            alt=""
            className="max-h-full max-w-full object-contain"
            onError={(e) => (e.currentTarget.style.visibility = "hidden")}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-gray-900 dark:text-white">{s.company_name}</span>
            <span className="shrink-0 rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-gray-500 dark:bg-white/10">
              {s.level.toUpperCase()}
            </span>
          </div>
          {!done && s.next_round_label ? (
            <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
              <NextIcon className="h-3.5 w-3.5" />
              {s.next_round_label}
            </span>
          ) : (
            done && <span className="mt-1 block text-xs text-gray-500">{s.completed_rounds} rounds completed</span>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${verdict ? verdict.chip : cls}`}>
          {verdict ? verdict.label : label}
        </span>
      </div>

      {/* progress */}
      <div className="mt-4">
        <div className="mb-1.5 flex justify-between text-xs text-gray-500">
          <span>{s.completed_rounds}/{s.total_rounds} rounds</span>
          <span className="font-medium text-gray-600 dark:text-gray-400">
            {s.total_score != null ? `Score ${s.total_score}` : `${pct}%`}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* footer */}
      <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-3 dark:border-white/10">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDelete(s);
          }}
          aria-label="Delete interview"
          className="rounded-lg p-1.5 text-gray-400 opacity-0 transition hover:bg-rose-500/10 hover:text-rose-500 focus:opacity-100 group-hover:opacity-100"
        >
          <TrashIcon className="h-4 w-4" />
        </button>
        <span className="flex items-center gap-1 text-sm font-semibold text-amber-600 dark:text-amber-400">
          {done ? "View scorecard" : "Resume"}
          <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </div>
  );
}

// The single most useful action on a return visit: jump straight back into the
// most recent unfinished loop. Promoted above the grid so it doesn't read as "just
// another card".
function ContinueHero({ s }: { s: SessionListItem }) {
  const navigate = useNavigate();
  const pct = s.total_rounds ? Math.round((s.completed_rounds / s.total_rounds) * 100) : 0;
  const NextIcon = (s.next_round_type && ROUND_ICON[s.next_round_type]) || ArrowRightIcon;

  return (
    <button
      onClick={() => navigate(`/interview/${s.id}`)}
      className="group relative mt-8 flex w-full items-center gap-5 overflow-hidden rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/[0.08] via-transparent to-rose-500/[0.08] p-5 text-left transition hover:-translate-y-0.5 hover:border-amber-500/50 hover:shadow-lg dark:border-amber-500/20"
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gradient-to-br from-amber-500/20 to-rose-500/20 blur-3xl" />
      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white p-2 ring-1 ring-black/5">
        <img
          src={logoUrl(s.company_logo, 64)}
          alt=""
          className="max-h-full max-w-full object-contain"
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
        />
      </div>
      <div className="relative min-w-0 flex-1">
        <div className="text-[11px] font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
          Continue where you left off
        </div>
        <div className="mt-1 flex items-center gap-2">
          <span className="truncate text-lg font-bold text-gray-900 dark:text-white">{s.company_name}</span>
          <span className="shrink-0 rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-gray-500 dark:bg-white/10">
            {s.level.toUpperCase()}
          </span>
        </div>
        {s.next_round_label && (
          <span className="mt-1.5 inline-flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-400">
            <NextIcon className="h-4 w-4 text-amber-500" />
            Up next: <span className="font-medium text-gray-800 dark:text-gray-200">{s.next_round_label}</span>
          </span>
        )}
        <div className="mt-3 flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500" style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 text-xs text-gray-500">{s.completed_rounds}/{s.total_rounds} rounds</span>
        </div>
      </div>
      <span className="relative hidden shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/25 transition group-hover:brightness-110 sm:flex">
        Resume
        <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

// One genuinely useful insight (not a wall of charts): which round types you're
// strong at vs. where to focus, averaged across everything you've completed.
function Readiness({ items }: { items: RoundReadiness[] }) {
  const strongest = items[0];
  const focus = items[items.length - 1];
  const totalRounds = items.reduce((a, r) => a + r.count, 0);

  const barColor = (type: string) =>
    type === strongest.type
      ? "bg-emerald-500"
      : type === focus.type
        ? "bg-rose-500"
        : "bg-gradient-to-r from-amber-500 to-rose-500";

  return (
    <section className="mt-8 rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Round readiness</h2>
        <span className="text-xs text-gray-400">avg across {totalRounds} rounds</span>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 py-1 font-medium text-emerald-600 dark:text-emerald-400">
          Strongest: {ROUND_NAME[strongest.type] ?? strongest.type} — {Math.round(strongest.avg)}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-500/10 px-2 py-1 font-medium text-rose-600 dark:text-rose-400">
          Focus area: {ROUND_NAME[focus.type] ?? focus.type} — {Math.round(focus.avg)}
        </span>
      </div>

      <div className="mt-4 space-y-2.5">
        {items.map((r) => {
          const Icon = ROUND_ICON[r.type] ?? CodeIcon;
          return (
            <div key={r.type} className="flex items-center gap-3">
              <Icon className="h-4 w-4 shrink-0 text-gray-400" />
              <span className="w-36 shrink-0 truncate text-sm text-gray-700 dark:text-gray-300">
                {ROUND_NAME[r.type] ?? r.type}
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                <div className={`h-full rounded-full ${barColor(r.type)}`} style={{ width: `${Math.max(4, r.avg)}%` }} />
              </div>
              <span className="w-8 shrink-0 text-right text-sm font-medium text-gray-700 dark:text-gray-300">
                {Math.round(r.avg)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Progress over time: your completed-loop scores in chronological order, so improvement (or
// drift) is visible at a glance. Pairs with Readiness (which says WHERE you're weak) to show
// whether you're actually getting better. Client-side from the sessions already loaded.
function ScoreTrend({ sessions }: { sessions: SessionListItem[] }) {
  const scored = sessions
    .filter((s) => s.status === "completed" && s.total_score != null)
    .slice()
    .reverse(); // sessions arrive newest-first → reverse to oldest→newest (left→right)
  if (scored.length < 2) return null;

  const scores = scored.map((s) => s.total_score as number);
  const delta = Math.round(scores[scores.length - 1] - scores[0]);
  const band = (v: number) => (v >= 65 ? "bg-emerald-500" : v >= 50 ? "bg-amber-500" : "bg-rose-500");
  const fmtDate = (s: SessionListItem) =>
    new Date(s.completed_at ?? s.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <section className="mt-8 rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Progress over time</h2>
        <span className={`text-xs font-semibold ${delta >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
          {delta >= 0 ? "+" : ""}{delta} since your first
        </span>
      </div>
      <div className="mt-4 flex h-28 items-end gap-1.5">
        {scored.map((s) => {
          const v = s.total_score as number;
          return (
            <div
              key={s.id}
              title={`${s.company_name} — ${fmtDate(s)}: ${Math.round(v)}`}
              className="group flex min-w-0 flex-1 flex-col items-center justify-end"
            >
              <span className="mb-1 text-[10px] font-semibold text-gray-400 opacity-0 transition group-hover:opacity-100">
                {Math.round(v)}
              </span>
              <div className={`w-full rounded-t ${band(v)}`} style={{ height: `${Math.max(4, v)}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-gray-400">
        <span>{fmtDate(scored[0])}</span>
        <span>{fmtDate(scored[scored.length - 1])}</span>
      </div>
    </section>
  );
}

// Per-criterion skill breakdown: how you score on each rubric axis (Communication, Correctness,
// …) averaged across all scored rounds, with a recent-vs-earlier trend arrow and a focus nudge
// toward the weakest. Complements round readiness (which axis to work on, not just which round).
function CriterionBreakdown({ items }: { items: CriterionTrend[] }) {
  const weakest = items[items.length - 1];
  const barColor = (v: number) => (v >= 65 ? "bg-emerald-500" : v >= 50 ? "bg-amber-500" : "bg-rose-500");
  const arrow = (d: number) => (d >= 3 ? "▲" : d <= -3 ? "▼" : "–");
  const arrowColor = (d: number) => (d >= 3 ? "text-emerald-500" : d <= -3 ? "text-rose-500" : "text-gray-300 dark:text-gray-600");

  return (
    <section className="mt-8 rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Skill breakdown</h2>
        <span className="text-xs text-gray-400">across your scored rounds</span>
      </div>
      {weakest && (
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-600 dark:text-rose-400">
          Focus: {weakest.name} — your lowest at {Math.round(weakest.avg)}
        </div>
      )}
      <div className="mt-4 space-y-2.5">
        {items.map((c) => (
          <div key={c.name} className="flex items-center gap-3">
            <span className="w-40 shrink-0 truncate text-sm text-gray-700 dark:text-gray-300">{c.name}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div className={`h-full rounded-full ${barColor(c.avg)}`} style={{ width: `${Math.max(4, c.avg)}%` }} />
            </div>
            <span
              className={`w-4 text-center text-xs ${arrowColor(c.delta)}`}
              title={c.delta ? `${c.delta > 0 ? "+" : ""}${c.delta} vs. earlier rounds` : "not enough history for a trend"}
            >
              {arrow(c.delta)}
            </span>
            <span className="w-8 shrink-0 text-right text-sm font-medium text-gray-700 dark:text-gray-300">
              {Math.round(c.avg)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

// At-a-glance breadth: which of the roster you've taken a loop at, plus a nudge toward
// the next untried one. A single compact row of logos — not a second card grid.
function CompanyCoverage({
  companies,
  practiced,
  atLimit,
  onPick,
}: {
  companies: CompanyListItem[];
  practiced: Set<string>;
  atLimit: boolean;
  onPick: (id: string) => void;
}) {
  const next = atLimit ? null : companies.find((c) => !practiced.has(c.id)) ?? null;

  return (
    <section className="mt-8 rounded-2xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Company coverage</h2>
        <span className="text-xs text-gray-400">{practiced.size}/{companies.length} practiced</span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2.5">
        {companies.map((c) => {
          const lit = practiced.has(c.id);
          const interactive = !atLimit || lit;
          return (
            <button
              key={c.id}
              type="button"
              title={lit ? `${c.name} — practiced` : atLimit ? c.name : `Practice ${c.name}`}
              onClick={() => interactive && onPick(c.id)}
              className={`flex h-10 w-10 items-center justify-center rounded-lg bg-white p-1.5 ring-1 transition ${
                lit
                  ? "shadow-sm ring-amber-500/40"
                  : "opacity-40 grayscale ring-black/5 hover:opacity-90 hover:grayscale-0 dark:ring-white/10"
              } ${interactive ? "cursor-pointer" : "cursor-default"}`}
            >
              <img
                src={logoUrl(c.logo_url, 48)}
                alt={c.name}
                className="max-h-full max-w-full object-contain"
                onError={(e) => (e.currentTarget.style.visibility = "hidden")}
              />
            </button>
          );
        })}
      </div>

      {next && (
        <button
          type="button"
          onClick={() => onPick(next.id)}
          className="group mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-amber-600 transition dark:text-amber-400"
        >
          Try {next.name} next
          <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </button>
      )}
    </section>
  );
}

function ConfirmDelete({
  session,
  busy,
  onCancel,
  onConfirm,
}: {
  session: SessionListItem;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-sm rounded-xl border border-black/10 bg-white p-6 dark:border-white/10 dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Delete this interview?</h3>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          This permanently removes your <strong>{session.company_name}</strong> ({session.level.toUpperCase()}) session and
          all its progress. This can't be undone.
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onCancel} disabled={busy} className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200">
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
          >
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FirstTime({ firstName, atLimit, onStart }: { firstName?: string | null; atLimit: boolean; onStart: () => void }) {
  const steps = [
    {
      Icon: TargetIcon,
      n: "01",
      title: "Target the role",
      body: "Pick from 15 top companies and your level, and we build the exact loop they actually run.",
    },
    {
      Icon: MicIcon,
      n: "02",
      title: "Face a real interviewer",
      body: "Think out loud, code while it watches your editor, whiteboard your design. It adapts to every move.",
    },
    {
      Icon: ChartIcon,
      n: "03",
      title: "Know where you stand",
      body: "A round-by-round scorecard, a hire / no-hire verdict, and a focused plan to level up.",
    },
  ];
  return (
    <div className="mx-auto max-w-3xl px-6 py-16 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 ring-1 ring-amber-500/20">
        <LogoMark size={38} />
      </div>
      <h1 className="mt-6 text-3xl font-bold text-gray-900 dark:text-white">Welcome{firstName ? `, ${firstName}` : ""} 👋</h1>
      <p className="mx-auto mt-2 max-w-md text-gray-600 dark:text-gray-400">
        You haven't run an interview yet. Pick a company and level, and we'll run the full loop with you.
      </p>
      <button
        onClick={onStart}
        disabled={atLimit}
        className="group mx-auto mt-8 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-7 py-3 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:scale-[1.03] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Start your first interview
        <ArrowRightIcon className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />
      </button>
      {atLimit && <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">You've used your interviews for this week. Resets within 7 days.</p>}

      <p className="mt-16 text-sm font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
        Here's how it works
      </p>
      <div className="mt-6 grid gap-5 text-left sm:grid-cols-3">
        {steps.map((s) => (
          <div
            key={s.n}
            className="group relative overflow-hidden rounded-2xl border border-black/10 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:border-amber-500/40 hover:shadow-xl hover:shadow-rose-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none"
          >
            <div className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-gradient-to-br from-amber-500/20 to-rose-500/20 opacity-0 blur-2xl transition duration-300 group-hover:opacity-100" />
            <span className="pointer-events-none absolute right-4 top-2 select-none text-5xl font-black leading-none text-black/[0.05] dark:text-white/[0.06]">
              {s.n}
            </span>
            <div className="relative flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
              <s.Icon className="h-6 w-6" />
            </div>
            <h3 className="relative mt-4 text-lg font-semibold text-gray-900 dark:text-white">{s.title}</h3>
            <p className="relative mt-1.5 text-sm leading-relaxed text-gray-600 dark:text-gray-400">{s.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const loadUser = useAuthStore((s) => s.loadUser);
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [readiness, setReadiness] = useState<RoundReadiness[]>([]);
  const [criteria, setCriteria] = useState<CriterionTrend[]>([]);
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState<SessionListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      listSessions(),
      getUsage().catch(() => null),
      getDashboardStats().catch(() => null),
      getCompanies().catch(() => [] as CompanyListItem[]),
    ])
      .then(([ss, u, stats, cs]) => {
        setSessions(ss);
        setUsage(u);
        setReadiness(stats?.readiness ?? []);
        setCriteria(stats?.criteria ?? []);
        setCompanies(cs);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadUser();
    load();
  }, [loadUser, load]);

  const firstName = user?.first_name ?? null;
  // Sessions arrive newest-first, so active[0] is the loop to resume.
  const active = sessions.filter((s) => s.status !== "completed");
  const done = sessions.filter((s) => s.status === "completed");
  const atLimit = usage ? usage.loops_used >= usage.loops_limit : false;

  const scored = sessions.filter((s) => s.total_score != null).map((s) => s.total_score as number);
  const avgScore = scored.length ? Math.round(scored.reduce((a, n) => a + n, 0) / scored.length) : null;
  const bestScore = scored.length ? Math.max(...scored) : null;
  const practiced = new Set(sessions.map((s) => s.company_id));

  const confirmDelete = async () => {
    if (!confirm) return;
    setDeleting(true);
    try {
      await deleteSession(confirm.id);
      setSessions((prev) => prev.filter((s) => s.id !== confirm.id));
      setConfirm(null);
    } catch (e) {
      setError(e);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell>
      {loading ? (
        <div className="px-6 py-20 text-center text-gray-500">Loading…</div>
      ) : error != null ? (
        <div className="px-6 py-20"><ErrorState error={error} onRetry={load} retryLabel="Reload" /></div>
      ) : sessions.length === 0 ? (
        <FirstTime firstName={firstName} atLimit={atLimit} onStart={() => navigate("/setup")} />
      ) : (
        <div className="mx-auto max-w-6xl px-6 py-10">
          {/* greeting + CTA */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
                Welcome back{firstName ? `, ${firstName}` : ""}
              </h1>
              <p className="mt-1 text-gray-600 dark:text-gray-400">Pick up where you left off, or start a fresh loop.</p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <button
                onClick={() => navigate("/setup")}
                disabled={atLimit}
                className="group inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                New interview
                <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </button>
              {usage && (
                <div className="flex items-center gap-2 text-xs text-gray-500">
                  <span>Weekly loops {usage.loops_used}/{usage.loops_limit}</span>
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <span
                      className="block h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500"
                      style={{ width: `${Math.min(100, (usage.loops_used / usage.loops_limit) * 100)}%` }}
                    />
                  </span>
                </div>
              )}
            </div>
          </div>

          {atLimit && (
            <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
              You've reached your weekly limit of {usage?.loops_limit} interviews. It resets within 7 days, and you can still resume or review existing ones.
            </p>
          )}

          {/* resume the latest unfinished loop */}
          {active.length > 0 && <ContinueHero s={active[0]} />}

          {/* stat tiles — counts + how you're actually scoring */}
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatTile label="Interviews" value={sessions.length} />
            <StatTile label="Completed" value={done.length} />
            <StatTile label="Avg score" value={avgScore ?? "—"} />
            <StatTile label="Best score" value={bestScore ?? "—"} />
          </div>

          {/* readiness — only once there's enough to compare strength vs. focus */}
          {readiness.length >= 2 && <Readiness items={readiness} />}

          {/* progress over time — improvement across completed loops */}
          <ScoreTrend sessions={sessions} />

          {/* skill breakdown — per-criterion strengths/weaknesses with a focus nudge */}
          {criteria.length >= 2 && <CriterionBreakdown items={criteria} />}

          {/* company coverage — breadth across the roster + a next-company nudge */}
          {companies.length > 0 && (
            <CompanyCoverage
              companies={companies}
              practiced={practiced}
              atLimit={atLimit}
              onPick={(id) => navigate(`/setup?company=${id}`)}
            />
          )}

          {/* remaining in-progress loops (the most recent one is the hero above) */}
          {active.length > 1 ? (
            <section className="mt-10">
              <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Also in progress</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {active.slice(1).map((s) => <SessionCard key={s.id} s={s} onDelete={setConfirm} />)}
              </div>
            </section>
          ) : (
            active.length === 0 && (
              <p className="mt-10 rounded-xl border border-dashed border-black/10 px-4 py-6 text-center text-sm text-gray-500 dark:border-white/10">
                No interviews in progress. {!atLimit && "Start a new loop to keep practicing."}
              </p>
            )
          )}

          {done.length > 0 && (
            <section className="mt-10">
              <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-500">Completed</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {done.map((s) => <SessionCard key={s.id} s={s} onDelete={setConfirm} />)}
              </div>
            </section>
          )}
        </div>
      )}

      {confirm && (
        <ConfirmDelete session={confirm} busy={deleting} onCancel={() => setConfirm(null)} onConfirm={confirmDelete} />
      )}
    </AppShell>
  );
}
