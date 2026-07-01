// OA round — HackerRank-style multi-question assessment: a vertical Q1/Q2… rail on the left,
// and a right pane that swaps between a coding editor and an MCQ panel by question type. The
// whole assessment is graded at once on "Finish" (coding vs hidden tests + MCQs vs answer key).
import { useMemo, useRef, useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { formatClock, useTimer } from "../../hooks/useTimer";
import { finishOA, runCode, type RoundBodyProps } from "../../lib/rounds";
import type { Language, OaItemView, RunResult } from "../../lib/types";
import CodeEditor from "../shared/CodeEditor";
import ErrorState from "../shared/ErrorState";
import QuestionPanel from "../shared/QuestionPanel";
import { CheckIcon, ChevronDownIcon, CodeIcon } from "../shared/icons";

const SECONDARY_BTN =
  "rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-200 dark:hover:border-amber-500/40";

const str = (v: unknown): string => (v == null ? "" : typeof v === "string" ? v : String(v));

function Field({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "error" }) {
  const color = tone === "error" ? "text-rose-600 dark:text-rose-300" : "text-gray-700 dark:text-gray-200";
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">{label}</div>
      <pre className={`mt-0.5 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-xs ${color}`}>
        {value || "—"}
      </pre>
    </div>
  );
}

// Per-case run results (examples only — hidden cases never run here). Collapsible, one open.
function RunOutput({ result }: { result: RunResult }) {
  const runs = result.runs.slice(0, 3);
  const [open, setOpen] = useState(0);
  return (
    <div className="rounded-lg border border-black/10 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-gray-500">
        Run output — {result.mode}
      </div>
      <div className="flex flex-col gap-2">
        {runs.map((raw, i) => {
          const r = raw as Record<string, unknown>;
          const passed = r.passed === true;
          const status = typeof r.status === "string" ? r.status : passed ? "Passed" : "Failed";
          const stderr = str(r.stderr).trim();
          const expected = "expected" in r ? str(r.expected) : null;
          const input = "input" in r ? str(r.input) : null;
          const isOpen = open === i;
          return (
            <div key={i} className="overflow-hidden rounded-md border border-black/5 bg-black/[0.02] dark:border-white/5 dark:bg-white/[0.02]">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? -1 : i)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
              >
                <span className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">Case {i + 1}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${passed ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/15 text-rose-700 dark:text-rose-300"}`}>
                    {passed ? "Passed" : status}
                  </span>
                </span>
                <ChevronDownIcon className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && (
                <div className="space-y-1.5 border-t border-black/5 px-2.5 pb-2.5 pt-2 dark:border-white/5">
                  {input != null && <Field label="Input" value={input} />}
                  {expected != null && <Field label="Expected" value={expected} />}
                  <Field label="Your output" value={str(r.stdout)} tone={!passed && !stderr ? "error" : "default"} />
                  {stderr && <Field label="Error" value={stderr} tone="error" />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const DIFF_TONE: Record<string, string> = {
  easy: "text-emerald-600 dark:text-emerald-400",
  medium: "text-amber-600 dark:text-amber-400",
  hard: "text-rose-600 dark:text-rose-400",
};

type CodeEntry = { language: Language; code: string };

export default function OARound({ sessionId, state, onCompleted }: RoundBodyProps) {
  // The assessment items: prefer the server's coding+MCQ set; fall back to a single coding item
  // for a legacy single-question OA.
  const items = useMemo<OaItemView[]>(() => {
    if (state.oa_items?.length) return state.oa_items;
    if (state.question) return [{ index: 0, kind: "coding", coding: state.question, mcq: null }];
    return [];
  }, [state.oa_items, state.question]);

  const [active, setActive] = useState(0);
  const [codeByQ, setCodeByQ] = useState<Record<string, CodeEntry>>({});
  const [mcqByQ, setMcqByQ] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<"run" | "examples" | "finish" | null>(null);
  const [runOut, setRunOut] = useState<RunResult | null>(null);
  const [stdin, setStdin] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [expired, setExpired] = useState(false);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);
  const finishedRef = useRef(false);

  const item = items[active];
  const codingId = item?.coding?.id ?? "";
  const entry: CodeEntry =
    item?.coding
      ? codeByQ[codingId] ?? { language: "python", code: item.coding.starter_code?.python ?? "" }
      : { language: "python", code: "" };

  const setEntry = (next: Partial<CodeEntry>) =>
    setCodeByQ((m) => ({ ...m, [codingId]: { ...entry, ...next } }));

  const onLang = (lang: Language) => {
    const starter = item?.coding?.starter_code?.[lang];
    setEntry({ language: lang, ...(starter ? { code: starter } : {}) });
  };

  const answered = (it: OaItemView) =>
    it.kind === "mcq"
      ? it.mcq != null && mcqByQ[it.mcq.id] !== undefined
      : it.coding != null && !!codeByQ[it.coding.id]?.code?.trim();
  const answeredCount = items.filter(answered).length;

  const doRun = async (useExamples: boolean) => {
    if (!item?.coding) return;
    setBusy(useExamples ? "examples" : "run");
    setError(null);
    try {
      setRunOut(
        await runCode(sessionId, state.id, {
          language: entry.language,
          code: entry.code,
          question_id: item.coding.id,
          ...(useExamples ? {} : { stdin }),
        })
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  // Grade + finalize the whole assessment. Idempotent (a manual click and the timer-expiry
  // auto-finish can't both fire). On failure we re-arm so it can be retried.
  const doFinish = async () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setBusy("finish");
    setError(null);
    setConfirmFinish(false);
    try {
      const coding = items
        .filter((i) => i.kind === "coding" && i.coding && codeByQ[i.coding.id]?.code?.trim())
        .map((i) => ({
          question_id: i.coding!.id,
          language: codeByQ[i.coding!.id].language,
          code: codeByQ[i.coding!.id].code,
        }));
      const mcq = items
        .filter((i) => i.kind === "mcq" && i.mcq && mcqByQ[i.mcq.id] !== undefined)
        .map((i) => ({ question_id: i.mcq!.id, selected_index: mcqByQ[i.mcq!.id] }));
      const res = await finishOA(sessionId, state.id, { coding, mcq });
      if (res.status === "completed") onCompleted();
    } catch (e) {
      setError(e);
      setBusy(null);
      finishedRef.current = false;
    }
  };

  // The server owns the clock; when it hits the deadline we auto-submit the candidate's current
  // answers (so partial work is graded, not zeroed). A ref keeps the latest closure since the
  // timer fires its callback only once.
  const finishRef = useRef(doFinish);
  finishRef.current = doFinish;
  useTimer(state.timer?.deadline ?? null, () => {
    setExpired(true);
    void finishRef.current();
  });

  if (!item) {
    return <div className="rounded-xl border border-black/10 bg-white p-5 text-sm text-gray-500 dark:border-white/10 dark:bg-white/[0.04]">No questions assigned to this round.</div>;
  }

  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[180px_minmax(0,1fr)]">
      {/* ── question rail ── */}
      <nav className="flex flex-row gap-2 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label="Questions">
        {items.map((it, i) => {
          const isCoding = it.kind === "coding";
          const done = answered(it);
          return (
            <button
              key={i}
              onClick={() => { setActive(i); setRunOut(null); setError(null); }}
              className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left transition lg:w-full ${
                i === active
                  ? "border-amber-500/50 bg-amber-500/[0.08] dark:border-amber-400/40"
                  : "border-black/10 bg-white hover:border-amber-500/30 dark:border-white/10 dark:bg-white/[0.04]"
              }`}
            >
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                done ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-black/5 text-gray-500 dark:bg-white/10 dark:text-gray-300"
              }`}>
                {done ? <CheckIcon className="h-4 w-4" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-gray-900 dark:text-white">Q{i + 1}</span>
                <span className="block text-[10px] font-medium uppercase tracking-wide text-gray-400">
                  {isCoding ? "Coding" : "MCQ"}
                </span>
              </span>
            </button>
          );
        })}
        <div className="hidden lg:mt-2 lg:block">
          <div className="rounded-xl border border-black/10 bg-black/[0.02] px-3 py-2 text-center dark:border-white/10 dark:bg-white/5">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">Answered</div>
            <div className="text-sm font-bold text-gray-900 dark:text-white">{answeredCount}/{items.length}</div>
          </div>
          <button
            onClick={() => setConfirmFinish(true)}
            disabled={!!busy || gate > 0}
            title={gate > 0 ? "Submission unlocks after 20% of the time" : undefined}
            className="mt-2 w-full rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-3 py-2 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {gate > 0 ? `Finish in ${formatClock(gate)}` : busy === "finish" ? "Grading…" : "Finish"}
          </button>
        </div>
      </nav>

      {/* ── active question pane ── */}
      <div className="flex min-w-0 flex-col gap-3">
        {item.kind === "coding" && item.coding ? (
          <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-[minmax(0,38%)_1fr]">
            <QuestionPanel question={item.coding} />
            <div className="flex min-w-0 flex-col gap-3">
              <CodeEditor
                language={entry.language}
                code={entry.code}
                onLanguageChange={onLang}
                onCodeChange={(c) => setEntry({ code: c })}
                height="52vh"
                lockPaste
              />
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => doRun(true)} disabled={!!busy} className={SECONDARY_BTN}>
                  {busy === "examples" ? "Running…" : "Run examples"}
                </button>
                <button onClick={() => doRun(false)} disabled={!!busy} className={SECONDARY_BTN}>
                  {busy === "run" ? "Running…" : "Run custom"}
                </button>
              </div>
              <textarea
                value={stdin}
                onChange={(e) => setStdin(e.target.value)}
                placeholder="Custom stdin for 'Run custom'…"
                rows={2}
                className="w-full rounded-lg border border-black/10 bg-black/[0.03] p-2 font-mono text-xs text-gray-700 outline-none placeholder:text-gray-400 focus:border-amber-500/50 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-200"
              />
              {runOut && <RunOutput result={runOut} />}
            </div>
          </div>
        ) : item.mcq ? (
          <McqPanel
            mcq={item.mcq}
            selected={mcqByQ[item.mcq.id]}
            onSelect={(idx) => setMcqByQ((m) => ({ ...m, [item.mcq!.id]: idx }))}
            index={active + 1}
          />
        ) : null}

        {expired && (
          <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-700 dark:text-amber-300">
            Time's up — submitting your answers…
          </div>
        )}

        {error != null && <ErrorState error={error} compact onRetry={() => setError(null)} retryLabel="Dismiss" />}

        {/* mobile finish (the rail's Finish is desktop-only) */}
        <button
          onClick={() => setConfirmFinish(true)}
          disabled={!!busy || gate > 0}
          className="lg:hidden rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {gate > 0 ? `Finish in ${formatClock(gate)}` : busy === "finish" ? "Grading…" : `Finish (${answeredCount}/${items.length})`}
        </button>
      </div>

      {confirmFinish && (
        <div className="fixed inset-0 z-[78] flex items-center justify-center bg-black/70 p-4" onClick={() => setConfirmFinish(false)}>
          <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-xl font-bold">Finish assessment?</h2>
            <ul className="mt-4 space-y-2 text-sm text-gray-600 dark:text-gray-300">
              <li>• You've answered <strong className="text-gray-900 dark:text-white">{answeredCount} of {items.length}</strong> questions.</li>
              <li>• Everything is graded now — coding against hidden tests, MCQs against the answer key.</li>
              <li>• This <strong className="text-gray-900 dark:text-white">submits and ends</strong> the round; you can't reopen it.</li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setConfirmFinish(false)} className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200">
                Keep working
              </button>
              <button onClick={doFinish} className="rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110">
                Finish & submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function McqPanel({
  mcq,
  selected,
  onSelect,
  index,
}: {
  mcq: NonNullable<OaItemView["mcq"]>;
  selected: number | undefined;
  onSelect: (i: number) => void;
  index: number;
}) {
  return (
    <div className="rounded-xl border border-black/10 bg-white p-6 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
          <CodeIcon className="h-3.5 w-3.5" /> Q{index} — MCQ
        </span>
        <span className={`text-[11px] font-semibold uppercase tracking-wide ${DIFF_TONE[mcq.difficulty] ?? "text-gray-400"}`}>
          {mcq.difficulty}
        </span>
      </div>
      <p className="mt-4 whitespace-pre-wrap font-mono text-sm leading-relaxed text-gray-800 dark:text-gray-100">
        {mcq.question}
      </p>
      <div className="mt-5 space-y-2.5">
        {mcq.options.map((opt, i) => {
          const picked = selected === i;
          return (
            <button
              key={i}
              onClick={() => onSelect(i)}
              className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                picked
                  ? "border-amber-500/60 bg-amber-500/[0.08] dark:border-amber-400/50"
                  : "border-black/10 bg-white hover:border-amber-500/30 dark:border-white/10 dark:bg-white/[0.03]"
              }`}
            >
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                picked ? "border-amber-500 bg-amber-500 text-white" : "border-black/20 text-gray-500 dark:border-white/20 dark:text-gray-300"
              }`}>
                {String.fromCharCode(65 + i)}
              </span>
              <span className="whitespace-pre-wrap text-gray-800 dark:text-gray-100">{opt}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
