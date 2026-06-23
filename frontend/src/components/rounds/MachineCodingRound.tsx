// Machine Coding round — long-form build against a generated spec.
// No live AI; the candidate reads the spec (left) and builds a working, well-structured
// solution in the editor (right). They can run a compile check as they go, and a gentle hint
// surfaces if they stall. The post-submission review agent grades the code against the spec's
// acceptance criteria on the scorecard. Code is persisted when the round is ended.
import { useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useIdleHint } from "../../hooks/useIdleHint";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { formatClock } from "../../hooks/useTimer";
import { completeRound, type RoundBodyProps } from "../../lib/rounds";
import type { Language } from "../../lib/types";
import CodeEditor from "../shared/CodeEditor";
import { CompileButton, CompileErrorsModal, useCompileCheck } from "../shared/CompileCheck";
import QuestionPanel from "../shared/QuestionPanel";
import { CheckIcon, InfoIcon, XIcon } from "../shared/icons";

// Rotating nudges shown if the candidate goes quiet — generic but useful for a build task.
const HINTS = [
  "Get a minimal end-to-end version working first, then refactor toward clean abstractions.",
  "Model the core entities as small classes with clear responsibilities — avoid one giant function.",
  "Re-read the spec: have you covered every stated requirement and edge case?",
  "Favour readable, extensible design over cramming in extra features.",
  "Add a clear entry point (a main / demo) so your solution is easy to run and review.",
  "Name things for intent — small, well-named methods read better than long ones.",
];

export default function MachineCodingRound({ sessionId, state, onCompleted }: RoundBodyProps) {
  const [language, setLanguage] = useState<Language>("python");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [showCompile, setShowCompile] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [showSubmitted, setShowSubmitted] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);

  const { compile, run, reset } = useCompileCheck(sessionId, state.id);
  const { hint, dismiss } = useIdleHint(HINTS);

  const onLang = (lang: Language) => {
    setLanguage(lang);
    reset();
  };
  const onCodeChange = (c: string) => {
    setCode(c);
    if (compile.status !== "idle") reset(); // stale once the code changes
  };

  const submit = () => {
    if (busy) return;
    if (!code.trim()) {
      setConfirmEmpty(true); // nothing written — warn it'll be scored 0
      return;
    }
    setSubmitted(true);
    setShowSubmitted(true);
  };

  const submitEmpty = () => {
    setConfirmEmpty(false);
    setSubmitted(true); // allowed, but the empty round will score 0 on review
  };

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeRound(sessionId, state.id, { code_submission: { language, code } });
      onCompleted();
    } catch (e) {
      setError(apiErrorMessage(e));
      setConfirmEnd(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="grid grid-cols-1 items-stretch gap-4 xl:h-[calc(100vh-7rem)] xl:grid-cols-[35fr_65fr]">
        {/* spec: build task + acceptance criteria */}
        {state.question ? (
          <QuestionPanel question={state.question} maxExamples={0} />
        ) : (
          <div className="min-h-0 overflow-auto rounded-xl border border-black/10 bg-white p-5 text-sm leading-relaxed text-gray-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-300">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Machine Coding</h3>
            <p className="mt-3">
              Build a working, well-structured solution: clear abstractions, sensible naming, and
              handling of edge cases. Focus on clean, extensible design over cramming features. Your
              code is reviewed after you submit.
            </p>
          </div>
        )}

        {/* editor (fills) + actions */}
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="min-h-0 flex-1">
            <CodeEditor language={language} code={code} onLanguageChange={onLang} onCodeChange={onCodeChange} fill lockPaste />
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <CompileButton compile={compile} onRun={() => run(language, code)} onView={() => setShowCompile(true)} disabled={busy} />

            <div className="ml-auto flex items-center gap-2.5">
              {submitted ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-3 py-1.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckIcon className="h-4 w-4" /> Submitted
                </span>
              ) : (
                <button
                  onClick={submit}
                  disabled={busy}
                  title="Submit your solution for review"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckIcon className="h-4 w-4" />
                  Submit
                </button>
              )}

              <button
                onClick={() => setConfirmEnd(true)}
                disabled={busy || gate > 0 || !submitted}
                title={
                  !submitted
                    ? "Submit your code before ending the round"
                    : gate > 0
                      ? "You can end the round after 20% of the time"
                      : undefined
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 px-4 py-1.5 text-sm font-semibold text-rose-600 transition hover:bg-rose-500 hover:text-white disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-rose-400 dark:hover:text-white dark:disabled:border-white/10 dark:disabled:text-gray-600"
              >
                {gate > 0 ? `End in ${formatClock(gate)}` : busy ? "Ending…" : "End round"}
              </button>
            </div>
          </div>

          {error && <p className="shrink-0 text-sm text-rose-500 dark:text-rose-400">{error}</p>}
        </div>
      </div>

      {showCompile && compile.status === "failed" && (
        <CompileErrorsModal error={compile.error ?? "Compilation failed."} onClose={() => setShowCompile(false)} />
      )}

      {/* transient idle nudge — centered, non-blocking, clears on activity or after 10s */}
      {hint && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="animate-toast-in pointer-events-auto flex max-w-md items-start gap-3 rounded-2xl border border-amber-500/30 bg-white p-4 shadow-2xl dark:bg-gray-900">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <InfoIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400">Hint</div>
              <p className="mt-1 text-sm leading-relaxed text-gray-700 dark:text-gray-200">{hint}</p>
            </div>
            <button
              onClick={dismiss}
              aria-label="Dismiss hint"
              className="shrink-0 text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {confirmEmpty && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={() => setConfirmEmpty(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold">Submit with no code?</h2>
            <ul className="mt-4 space-y-2 text-sm text-gray-600 dark:text-gray-300">
              <li>• The editor is empty — there's nothing to review.</li>
              <li>
                • If you submit and end now, this round will be scored{" "}
                <strong className="text-gray-900 dark:text-white">0</strong>.
              </li>
              <li>• You can keep working and submit a real solution instead.</li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmEmpty(false)}
                className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
              >
                Keep working
              </button>
              <button
                onClick={submitEmpty}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-600"
              >
                Submit empty
              </button>
            </div>
          </div>
        </div>
      )}

      {showSubmitted && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowSubmitted(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-center text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500">
              <CheckIcon className="h-7 w-7" />
            </span>
            <h2 className="mt-4 text-xl font-bold">Solution submitted</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-gray-600 dark:text-gray-400">
              Your code is locked in for review. You can keep refining it and submit again, or end the round to
              finalise and move on.
            </p>
            <button
              onClick={() => setShowSubmitted(false)}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {confirmEnd && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={() => !busy && setConfirmEnd(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold">End this round?</h2>
            <ul className="mt-4 space-y-2 text-sm text-gray-600 dark:text-gray-300">
              <li>• This finalises your submitted solution and finishes the round.</li>
              <li>
                • Once ended, the round is <strong className="text-gray-900 dark:text-white">locked</strong>. You can't
                reopen or redo it.
              </li>
              <li>• You can end even if it isn't fully complete — you'll move on with what you've built.</li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmEnd(false)}
                disabled={busy}
                className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
              >
                Keep working
              </button>
              <button
                onClick={end}
                disabled={busy}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
              >
                {busy ? "Ending…" : "End round"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
