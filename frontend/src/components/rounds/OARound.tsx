// OA round — timed Monaco editor, run against examples/custom stdin, submit to grade.
import { useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { formatClock } from "../../hooks/useTimer";
import { runCode, submitCode, type RoundBodyProps } from "../../lib/rounds";
import type { Language, RunResult, SubmitResult } from "../../lib/types";
import CodeEditor from "../shared/CodeEditor";
import QuestionPanel from "../shared/QuestionPanel";
import { ChevronDownIcon } from "../shared/icons";

const VERDICT_COLOR: Record<string, string> = {
  accepted: "text-emerald-600 dark:text-emerald-400",
  partial: "text-amber-600 dark:text-amber-400",
  wrong_answer: "text-rose-600 dark:text-rose-400",
  compile_error: "text-rose-600 dark:text-rose-400",
};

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

// Per-case run results — collapsible accordion, one case open at a time, capped at 2.
// Only what the grader looks at (output vs expected); no raw JSON noise.
function RunOutput({ result }: { result: RunResult }) {
  const runs = result.runs.slice(0, 2);
  const [open, setOpen] = useState(0);
  return (
    <div className="rounded-lg border border-black/10 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-gray-500">
        Run output · {result.mode}
      </div>
      <div className="flex flex-col gap-2">
        {runs.map((raw, i) => {
          const r = raw as Record<string, unknown>;
          const passed = r.passed === true;
          const status = typeof r.status === "string" ? r.status : passed ? "Passed" : "Failed";
          const stderr = str(r.stderr).trim();
          const expected = "expected" in r ? str(r.expected) : null;
          const input = "input" in r ? str(r.input) : null;
          const time = typeof r.time === "number" ? `${r.time}s` : null;
          const isOpen = open === i;
          return (
            <div
              key={i}
              className="overflow-hidden rounded-md border border-black/5 bg-black/[0.02] dark:border-white/5 dark:bg-white/[0.02]"
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? -1 : i)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
              >
                <span className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">Case {i + 1}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      passed
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {passed ? "Passed" : status}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {time && <span className="text-[10px] text-gray-400">{time}</span>}
                  <ChevronDownIcon
                    className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                  />
                </span>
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

export default function OARound({ sessionId, state, onCompleted }: RoundBodyProps) {
  const q = state.question;
  const [language, setLanguage] = useState<Language>("python");
  const [code, setCode] = useState(q?.starter_code?.python ?? "");
  const [stdin, setStdin] = useState("");
  const [busy, setBusy] = useState<"run" | "examples" | "submit" | null>(null);
  const [runOut, setRunOut] = useState<RunResult | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);

  const onLang = (lang: Language) => {
    setLanguage(lang);
    if (q?.starter_code?.[lang]) setCode(q.starter_code[lang]);
  };

  const doRun = async (useExamples: boolean) => {
    setBusy(useExamples ? "examples" : "run");
    setError(null);
    setResult(null);
    try {
      setRunOut(
        await runCode(sessionId, state.id, {
          language,
          code,
          ...(useExamples ? {} : { stdin }),
        })
      );
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const doSubmit = async () => {
    setBusy("submit");
    setError(null);
    setRunOut(null);
    try {
      const res = await submitCode(sessionId, state.id, { language, code });
      setResult(res);
      if (res.status === "completed") onCompleted(); // OA auto-completes on submit
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,34%)_1fr]">
      <QuestionPanel question={q} />

      <div className="flex min-w-0 flex-col gap-3">
        <CodeEditor
          language={language}
          code={code}
          onLanguageChange={onLang}
          onCodeChange={setCode}
          height="60vh"
          lockPaste
        />

        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => doRun(true)} disabled={!!busy} className={SECONDARY_BTN}>
            {busy === "examples" ? "Running…" : "Run examples"}
          </button>
          <button onClick={() => doRun(false)} disabled={!!busy} className={SECONDARY_BTN}>
            {busy === "run" ? "Running…" : "Run custom"}
          </button>
          <button
            onClick={doSubmit}
            disabled={!!busy || gate > 0}
            title={gate > 0 ? "Submission unlocks after 20% of the time" : undefined}
            className="ml-auto rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-1.5 text-sm font-medium text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {gate > 0 ? `Submit in ${formatClock(gate)}` : busy === "submit" ? "Submitting…" : "Submit"}
          </button>
        </div>

        <textarea
          value={stdin}
          onChange={(e) => setStdin(e.target.value)}
          placeholder="Custom stdin for 'Run custom'…"
          rows={2}
          className="w-full rounded-lg border border-black/10 bg-black/[0.03] p-2 font-mono text-xs text-gray-700 outline-none placeholder:text-gray-400 focus:border-amber-500/50 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-200"
        />

        {error && <p className="text-sm text-rose-500 dark:text-rose-400">{error}</p>}

        {runOut && <RunOutput result={runOut} />}

        {result && (
          <div className="rounded-lg border border-black/10 bg-white p-3 text-sm dark:border-white/10 dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <span className={`font-semibold capitalize ${VERDICT_COLOR[result.verdict] ?? "text-gray-700 dark:text-gray-200"}`}>
                {result.verdict.replace("_", " ")}
              </span>
              <span className="text-gray-600 dark:text-gray-300">
                {result.passed}/{result.total} cases · {result.score}/{result.max_score}
              </span>
            </div>
            {result.compile_output && (
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-xs text-rose-600 dark:text-rose-300">
                {result.compile_output}
              </pre>
            )}
            <div className="mt-2 flex flex-wrap gap-1">
              {result.cases.map((c) => (
                <span
                  key={c.index}
                  title={c.status}
                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                    c.passed
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  }`}
                >
                  #{c.index}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
