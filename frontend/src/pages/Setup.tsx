// Setup — pick company + level, optionally upload a resume, create a session.
// Two-column configurator: a numbered step flow on the left (company → level →
// resume) and a sticky "live summary" rail on the right that fills in as you choose.
// Pre-fills from the user's profile defaults (level, target company, resume).
import { useEffect, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import AppShell from "../components/shared/AppShell";
import {
  ArrowRightIcon,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  CodeIcon,
  FileIcon,
  LayersIcon,
  NetworkIcon,
  StopwatchIcon,
  TargetIcon,
  TrashIcon,
  UsersIcon,
} from "../components/shared/icons";
import ErrorState from "../components/shared/ErrorState";
import { logoUrl } from "../lib/constants";
import { createSession, getCompanies, getCompany, uploadResume } from "../lib/sessions";
import { questionCountLabel, ROUND_DESC, type CompanyDetail, type CompanyListItem } from "../lib/types";

// Rounds where a discrete question count is meaningful to show in the loop preview.
const COUNTED_ROUND_TYPES = new Set(["oa", "dsa", "machine_coding", "system_design"]);
import { useAuthStore } from "../store/authStore";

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

type StepState = "done" | "active" | "todo";

// Step badge sitting in the left gutter; a connector line threads through them to read
// as a guided flow rather than three detached cards.
function StepBadge({ n, state }: { n: number; state: StepState }) {
  return (
    <span
      className={`relative z-10 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
        state === "done"
          ? "bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-sm shadow-rose-500/30"
          : state === "active"
            ? "bg-white text-amber-600 ring-2 ring-amber-500/60 dark:bg-gray-900 dark:text-amber-400"
            : "bg-black/[0.06] text-gray-400 dark:bg-white/10 dark:text-gray-500"
      }`}
    >
      {state === "done" ? <CheckIcon className="h-4 w-4" /> : n}
    </span>
  );
}

function SectionHead({
  title,
  subtitle,
  badge,
  action,
}: {
  title: string;
  subtitle: string;
  badge?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h2>
          {badge}
        </div>
        <p className="text-xs text-gray-400">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

export default function Setup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const loadUser = useAuthStore((s) => s.loadUser);
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [selected, setSelected] = useState<CompanyDetail | null>(null);
  const [level, setLevel] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [defaultResumeName, setDefaultResumeName] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [companyOpen, setCompanyOpen] = useState(true);
  const prefilled = useRef(false);

  useEffect(() => {
    loadUser();
    getCompanies().then(setCompanies).catch(setError);
  }, [loadUser]);

  const pickCompany = async (id: string) => {
    setError(null);
    setLevel(null);
    try {
      setSelected(await getCompany(id));
      setCompanyOpen(false); // collapse once chosen
    } catch (e) {
      setError(e);
    }
  };

  // pre-fill from profile defaults (once)
  useEffect(() => {
    if (prefilled.current || !user || companies.length === 0) return;
    prefilled.current = true;
    (async () => {
      // A ?company= deep-link (e.g. from the dashboard's "recommended next") wins over
      // the profile's saved target.
      const requested = params.get("company");
      const tc =
        (requested && companies.some((c) => c.id === requested) ? requested : null) ??
        user.target_companies?.find((id) => companies.some((c) => c.id === id));
      if (tc) await pickCompany(tc);
      if (user.default_level) setLevel(user.default_level);
      if (user.default_resume_id) {
        setResumeId(user.default_resume_id);
        setDefaultResumeName(user.default_resume_name ?? null);
      }
    })();
  }, [user, companies]); // eslint-disable-line react-hooks/exhaustive-deps

  const onResume = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { resume_id } = await uploadResume(file);
      setResumeId(resume_id);
      setDefaultResumeName(null); // a freshly uploaded resume overrides the default
      setUploadedName(file.name);
    } catch (e) {
      setError(e);
    } finally {
      setUploading(false);
    }
  };

  const removeResume = () => {
    setResumeId(null);
    setDefaultResumeName(null);
    setUploadedName(null);
  };

  const start = async () => {
    if (!selected || !level) return;
    setCreating(true);
    setError(null);
    try {
      const session = await createSession({
        company_id: selected.id,
        level,
        resume_id: resumeId ?? undefined,
      });
      navigate(`/interview/${session.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setCreating(false);
    }
  };

  const rounds = selected && level ? selected.levels[level]?.rounds ?? [] : [];
  const totalMin = rounds.reduce((a, r) => a + r.duration_minutes, 0);
  const totalLabel =
    totalMin >= 60 ? `${Math.floor(totalMin / 60)}h${totalMin % 60 ? ` ${totalMin % 60}m` : ""}` : `${totalMin}m`;

  const card = "rounded-2xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-white/[0.04]";

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">Set up your interview</h1>
          <p className="mt-1.5 text-gray-600 dark:text-gray-400">
            Pick where you're interviewing, and we'll build the exact loop they run.
          </p>
          {error != null && !selected && <div className="mt-4"><ErrorState error={error} compact /></div>}
        </div>

        <div className="mt-8 grid items-stretch gap-6 lg:grid-cols-12">
          {/* ── LEFT: guided step flow ──────────────────────────────────── */}
          <div className="relative flex flex-col lg:col-span-7">
            {/* connector line threading the step badges in the gutter */}
            <span className="pointer-events-none absolute bottom-10 left-3.5 top-6 w-px bg-gradient-to-b from-amber-500/50 via-black/10 to-transparent dark:via-white/10" />
            <div className="flex flex-1 flex-col justify-between gap-4">
            {/* Step 1 — Company */}
            <div className="relative flex gap-4">
              <StepBadge n={1} state={selected ? "done" : "active"} />
              <section className={`${card} flex-1`}>
              <SectionHead
                title="Company"
                subtitle="Where you're interviewing"
                action={
                  selected && !companyOpen ? (
                    <button
                      onClick={() => setCompanyOpen(true)}
                      className="text-xs font-medium text-amber-600 hover:underline dark:text-amber-400"
                    >
                      Change
                    </button>
                  ) : null
                }
              />
              {companyOpen ? (
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {companies.map((c) => {
                    const on = selected?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        onClick={() => pickCompany(c.id)}
                        className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                          on
                            ? "border-amber-500/50 bg-amber-500/10 ring-1 ring-amber-500/30"
                            : "border-black/10 bg-white hover:-translate-y-0.5 hover:border-amber-500/30 hover:shadow-md dark:border-white/10 dark:bg-white/[0.03]"
                        }`}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-black/5">
                          <img
                            src={logoUrl(c.logo_url, 64)}
                            alt=""
                            className="max-h-full max-w-full object-contain"
                            onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                          />
                        </span>
                        <span className="truncate text-sm font-medium text-gray-900 dark:text-white">{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                selected && (
                  <button
                    onClick={() => setCompanyOpen(true)}
                    className="mt-4 flex w-full items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.07] p-3 text-left transition hover:bg-amber-500/[0.1]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white p-1.5 ring-1 ring-black/5">
                      <img src={logoUrl(selected.logo_url, 64)} alt="" className="max-h-full max-w-full object-contain" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 dark:text-white">{selected.name}</div>
                      {selected.about && <div className="truncate text-xs text-gray-500">{selected.about.domain}</div>}
                    </div>
                    <span className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
                      <CheckIcon className="h-3.5 w-3.5" />
                    </span>
                  </button>
                )
              )}
              </section>
            </div>

            {/* Step 2 — Level */}
            <div className="relative flex gap-4">
              <StepBadge n={2} state={level ? "done" : selected ? "active" : "todo"} />
              <section className={`${card} flex-1 ${!selected ? "opacity-60" : ""}`}>
              <SectionHead title="Level" subtitle="Your target seniority" />
              {!selected ? (
                <p className="mt-4 text-sm text-gray-400">Pick a company to choose your level.</p>
              ) : (
                <>
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                    {Object.entries(selected.levels).map(([key, lvl]) => {
                      const on = level === key;
                      return (
                        <button
                          key={key}
                          onClick={() => setLevel(key)}
                          className={`flex flex-col rounded-xl border px-3.5 py-3 text-left transition ${
                            on
                              ? "border-transparent bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/20"
                              : "border-black/10 bg-white hover:-translate-y-0.5 hover:border-amber-500/30 hover:shadow-md dark:border-white/10 dark:bg-white/[0.03]"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className={`font-semibold ${on ? "text-white" : "text-gray-900 dark:text-white"}`}>
                              {key.toUpperCase()}
                            </span>
                            {on && <CheckIcon className="h-4 w-4 text-white" />}
                          </div>
                          <span className={`text-xs ${on ? "text-white/85" : "text-gray-500"}`}>{lvl.title}</span>
                          {(lvl.ctc_inr ?? lvl.ctc_usd) && (
                            <span className={`mt-2 text-[13px] font-bold ${on ? "text-white" : "text-amber-600 dark:text-amber-300"}`}>
                              {lvl.ctc_inr ?? lvl.ctc_usd}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {level &&
                    selected.levels[level] &&
                    (() => {
                      const lvl = selected.levels[level];
                      if (!lvl) return null;
                      return (
                        <div className="mt-3 overflow-hidden rounded-xl border border-black/5 dark:border-white/10">
                          {/* expectations */}
                          <div className="bg-amber-500/[0.05] p-4 dark:bg-white/[0.02]">
                            <div className="flex items-center gap-2">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                <TargetIcon className="h-3.5 w-3.5" />
                              </span>
                              <div className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">
                                The bar at {level.toUpperCase()}
                              </div>
                            </div>
                            {lvl.expectations && (
                              <p
                                title={lvl.expectations}
                                className="mt-2 line-clamp-2 text-sm leading-relaxed text-gray-700 dark:text-gray-300"
                              >
                                {lvl.expectations}
                              </p>
                            )}
                          </div>
                          {/* comp footer */}
                          {(lvl.ctc_inr || lvl.ctc_usd) && (
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-black/5 bg-black/[0.02] px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                              <span className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">
                                💰 Est. total comp
                              </span>
                              <span className="text-base font-bold text-amber-600 dark:text-amber-300">
                                {lvl.ctc_inr ?? lvl.ctc_usd}
                              </span>
                              {lvl.ctc_inr && lvl.ctc_usd && (
                                <span className="text-xs text-gray-400">({lvl.ctc_usd} in the US)</span>
                              )}
                              <span className="ml-auto text-[10px] italic text-gray-400/60 dark:text-gray-500/70">Source: levels.fyi</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                </>
              )}
              </section>
            </div>

            {/* Step 3 — Resume */}
            <div className="relative flex gap-4">
              <StepBadge n={3} state={resumeId ? "done" : level ? "active" : "todo"} />
              <section className={`${card} flex-1 ${!level ? "opacity-60" : ""}`}>
              <SectionHead
                title="Resume"
                subtitle="Personalises your live interview rounds"
                badge={
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                    Optional
                  </span>
                }
              />
              {!level ? (
                <p className="mt-4 text-sm text-gray-400">Choose a level first — your resume tailors the live rounds.</p>
              ) : uploading ? (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.05] px-4 py-5">
                  <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-amber-500/30 border-t-amber-500" />
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Uploading &amp; parsing your résumé…</span>
                </div>
              ) : resumeId ? (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] p-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-sm">
                    <FileIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-gray-900 dark:text-white">
                        {defaultResumeName ?? uploadedName ?? "Your résumé"}
                      </span>
                      <CheckIcon className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    </div>
                    <div className="text-xs text-gray-500">{defaultResumeName ? "Default résumé — ready" : "Attached — ready"}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <label className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-400">
                      Replace
                      <input type="file" accept="application/pdf" className="hidden" onChange={(e) => onResume(e.target.files?.[0])} />
                    </label>
                    <button
                      onClick={removeResume}
                      aria-label="Remove résumé"
                      title="Remove résumé"
                      className="rounded-lg p-1.5 text-gray-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) onResume(f);
                  }}
                  className={`mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-7 text-center transition ${
                    dragOver
                      ? "border-amber-500 bg-amber-500/[0.07]"
                      : "border-black/15 hover:border-amber-500/50 hover:bg-amber-500/[0.03] dark:border-white/15"
                  }`}
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/10 text-amber-500">
                    <FileIcon className="h-5 w-5" />
                  </span>
                  <div className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    Drag &amp; drop your résumé, or <span className="text-amber-600 dark:text-amber-400">browse</span>
                  </div>
                  <div className="text-xs text-gray-400">PDF — we read your projects &amp; skills to tailor questions</div>
                  <input type="file" accept="application/pdf" className="hidden" onChange={(e) => onResume(e.target.files?.[0])} />
                </label>
              )}
              </section>
            </div>
            </div>
          </div>

          {/* ── RIGHT: live summary rail ────────────────────────────────── */}
          <aside className="flex lg:col-span-5">
            <div className="flex w-full flex-1 flex-col overflow-hidden rounded-2xl border border-black/10 bg-white/80 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/[0.04]">
              {!selected ? (
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500">
                    <NetworkIcon className="h-6 w-6" />
                  </span>
                  <p className="mt-4 text-sm font-medium text-gray-700 dark:text-gray-300">Your interview loop</p>
                  <p className="mt-1 text-xs text-gray-400">Pick a company to preview the exact rounds they run.</p>
                </div>
              ) : (
                <>
                  {/* company header */}
                  <div className="border-b border-black/5 bg-gradient-to-br from-amber-500/[0.08] to-rose-500/[0.06] p-5 dark:border-white/10">
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white p-1.5 ring-1 ring-black/5">
                        <img src={logoUrl(selected.logo_url, 64)} alt="" className="max-h-full max-w-full object-contain" />
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-gray-900 dark:text-white">{selected.name}</div>
                        {selected.about && <div className="truncate text-xs text-gray-500">{selected.about.domain}</div>}
                      </div>
                    </div>

                    {selected.about && (
                      <div className="mt-4 grid grid-cols-3 gap-2">
                        {[
                          ["Founded", selected.about.founded],
                          ["HQ", selected.about.hq],
                          ["Employees", selected.about.employees],
                        ].map(([label, value]) => (
                          <div key={label} className="rounded-lg bg-white/60 px-2 py-1.5 dark:bg-white/[0.04]">
                            <div className="text-[9px] font-semibold uppercase tracking-widest text-gray-500">{label}</div>
                            <div className="mt-0.5 truncate text-xs font-medium text-gray-800 dark:text-gray-200">{value}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col gap-4 p-5">
                    {/* how they interview */}
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-gray-500">
                        <ChatIcon className="h-3.5 w-3.5 text-amber-500" /> How they interview
                      </div>
                      <div className="mt-2 rounded-lg border-l-2 border-amber-500/50 bg-amber-500/[0.04] py-2 pl-3 pr-2">
                        <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{selected.interview_style}</p>
                      </div>
                    </div>

                    {/* what they assess */}
                    {selected.focus_areas.length > 0 && (
                      <div>
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-gray-500">
                          <TargetIcon className="h-3.5 w-3.5 text-amber-500" /> What they'll test you on
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {selected.focus_areas.map((f) => (
                            <span
                              key={f}
                              className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* loop overview */}
                    {rounds.length > 0 ? (
                      <div className="border-t border-black/5 pt-4 dark:border-white/10">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Your interview loop</h3>
                          <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                            <ClockIcon className="h-3.5 w-3.5" />
                            {rounds.length} rounds — ~{totalLabel}
                          </span>
                        </div>
                        <ol className="mt-3">
                          {rounds.map((r, i) => {
                            const Icon = ROUND_ICON[r.type] ?? ArrowRightIcon;
                            const last = i === rounds.length - 1;
                            return (
                              <li key={r.order} className="flex gap-3">
                                {/* numbered node + thin connector */}
                                <div className="flex flex-col items-center">
                                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.04] text-[11px] font-bold text-gray-500 ring-1 ring-black/10 dark:bg-white/[0.06] dark:text-gray-300 dark:ring-white/10">
                                    {i + 1}
                                  </span>
                                  {!last && <span className="my-1 w-px flex-1 bg-black/10 dark:bg-white/10" />}
                                </div>
                                {/* content */}
                                <div className={`min-w-0 flex-1 ${last ? "" : "pb-3.5"}`}>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-gray-900 dark:text-white">
                                      <Icon className="h-3.5 w-3.5 shrink-0 text-gray-400 dark:text-gray-500" />
                                      <span className="truncate">{r.label}</span>
                                    </span>
                                    <span className="shrink-0 text-xs font-medium text-gray-400">{r.duration_minutes}m</span>
                                  </div>
                                  <p className="mt-0.5 text-xs leading-snug text-gray-500">{ROUND_DESC[r.type] ?? ""}</p>
                                  {COUNTED_ROUND_TYPES.has(r.type) && questionCountLabel(r.question_plan) && (
                                    <span className="mt-1 inline-block rounded bg-black/[0.04] px-1.5 py-0.5 text-[10px] font-semibold text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                                      {questionCountLabel(r.question_plan)}
                                    </span>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    ) : (
                      <div className="border-t border-black/5 pt-4 text-xs text-gray-400 dark:border-white/10">
                        Choose a level to see the full round-by-round loop.
                      </div>
                    )}

                    {/* CTA pinned to the bottom so the rail bottom aligns with the left column */}
                    <div className="mt-auto space-y-3 pt-2">
                      {error != null && <ErrorState error={error} compact />}
                      <button
                        onClick={start}
                        disabled={!selected || !level || creating}
                        className="group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-7 py-3 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {creating ? "Creating…" : "Start interview"}
                        {!creating && <ArrowRightIcon className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />}
                      </button>
                      {!level && (
                        <p className="text-center text-xs text-gray-400">Select a level to start your loop.</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
