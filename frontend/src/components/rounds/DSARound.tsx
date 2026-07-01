// DSA round — coding platform + live voice interviewer (WebSocket).
// The editor snapshot is pushed every 5s so the agent can watch the code.
// Hints are request-driven and only fired when the candidate has been idle a while
// (or the AI has been quiet), then surfaced as a brief toast + a recent-3 list.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useDsaSocket } from "../../hooks/useWebSocket";
import { useKokoroLoader } from "../../hooks/useKokoroLoader";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { formatClock } from "../../hooks/useTimer";
import { pickPersona, roleTitle } from "../../lib/persona";
import { completeRound, runCode, type RoundBodyProps } from "../../lib/rounds";
import type { Language } from "../../lib/types";
import CodeEditor from "../shared/CodeEditor";
import { HintToast, type Toast } from "../shared/HintToast";
import QuestionPanel from "../shared/QuestionPanel";
import VoicePanel from "../shared/VoicePanel";
import { CheckIcon, RetryIcon, XIcon } from "../shared/icons";

const SECONDARY_BTN =
  "rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-200 dark:hover:border-amber-500/40";

const HINT_COOLDOWN_MS = 45 * 1000; // min gap between on-demand "I'm stuck" hint requests

type CompileState = { status: "idle" | "running" | "passed" | "failed"; error?: string };

export default function DSARound({ sessionId, state, onCompleted }: RoundBodyProps) {
  const q = state.question;
  const [language, setLanguage] = useState<Language>("python");
  const [code, setCode] = useState(q?.starter_code?.python ?? "");
  const [hints, setHints] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState<"end" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [compile, setCompile] = useState<CompileState>({ status: "idle" });
  const [showCompile, setShowCompile] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [hintCooling, setHintCooling] = useState(false);

  const { connected, agentMessage, hint, error: socketError, sendUserMessage, sendCode, requestHint } =
    useDsaSocket(state.id);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);
  useKokoroLoader(true); // ensure the neural voice is loading even on a direct/resumed entry

  const interviewer = useMemo(() => {
    const p = pickPersona(sessionId, state.round_order);
    return { name: p.name, role: roleTitle(state.type), voice: p.voice, gender: p.gender };
  }, [sessionId, state.round_order, state.type]);

  // activity tracking, to gate hint requests
  const lastActivity = useRef(Date.now());
  const thinkingSince = useRef(0);
  const lastHintReq = useRef(0);
  const touch = useCallback(() => {
    lastActivity.current = Date.now();
  }, []);

  useEffect(() => {
    if (agentMessage) touch(); // the AI saying something counts as activity
    if (agentMessage?.final) {
      setThinking(false);
      thinkingSince.current = 0;
    }
  }, [agentMessage, touch]);
  useEffect(() => {
    if (socketError) {
      setThinking(false);
      thinkingSince.current = 0;
    }
  }, [socketError]);

  // a new hint → append (recent 3 shown) + show a 5s toast. Skip repeats so the same
  // nudge doesn't stack up when nothing has changed.
  const hintToastId = useRef(0);
  const lastHint = useRef<string | null>(null);
  useEffect(() => {
    if (!hint || hint === lastHint.current) return;
    lastHint.current = hint;
    setHints((h) => [...h, hint]);
    setToast({ id: ++hintToastId.current, text: hint });
  }, [hint]);

  // A passed compile check reverts to its default state after 10s.
  useEffect(() => {
    if (compile.status !== "passed") return;
    const t = setTimeout(() => setCompile({ status: "idle" }), 10000);
    return () => clearTimeout(t);
  }, [compile.status]);

  // push the latest code snapshot every 5s (refs avoid resetting the interval per keystroke)
  const codeRef = useRef(code);
  const langRef = useRef(language);
  codeRef.current = code;
  langRef.current = language;
  useEffect(() => {
    const id = setInterval(() => sendCode(langRef.current, codeRef.current), 5000);
    return () => clearInterval(id);
  }, [sendCode]);

  // Hints are now an explicit, graded "I'm stuck" lifeline (see askHint) — no auto-firing on idle.
  const askHint = useCallback(() => {
    if (!connected || hintCooling) return;
    touch();
    lastHintReq.current = Date.now();
    requestHint();
    setHintCooling(true);
    setTimeout(() => setHintCooling(false), HINT_COOLDOWN_MS);
  }, [connected, hintCooling, requestHint, touch]);

  const onLang = (lang: Language) => {
    touch();
    setLanguage(lang);
    setCompile({ status: "idle" });
    if (q?.starter_code?.[lang]) setCode(q.starter_code[lang]);
  };

  const onCodeChange = (c: string) => {
    touch();
    setCode(c);
    if (compile.status !== "idle") setCompile({ status: "idle" }); // stale once code changes
  };

  const handleVoiceSubmit = (text: string) => {
    touch();
    thinkingSince.current = Date.now();
    setThinking(true);
    sendUserMessage(text);
  };

  const doCompileCheck = async () => {
    setCompile({ status: "running" });
    try {
      // run with empty stdin — we only care whether it COMPILES (runtime errors still "compiled").
      const res = await runCode(sessionId, state.id, { language, code, stdin: "" });
      const run = (res.runs?.[0] ?? {}) as Record<string, unknown>;
      const status = String(run.status ?? "");
      const stderr = String(run.stderr ?? run.compile_output ?? "").trim();
      // Compiled langs surface "Compilation Error"; Python/JS report syntax issues at
      // runtime, so also catch SyntaxError/IndentationError in stderr. A plain runtime
      // crash on empty stdin (e.g. EOFError) still counts as "compiled".
      const failed =
        /compil/i.test(status) || /\b(SyntaxError|IndentationError|TabError|ParseError)\b/.test(stderr);
      if (failed) {
        setCompile({ status: "failed", error: stderr || "Compilation failed." });
      } else {
        setCompile({ status: "passed" });
      }
    } catch (e) {
      setCompile({ status: "failed", error: apiErrorMessage(e) });
    }
  };

  const doEnd = async () => {
    setBusy("end");
    setError(null);
    try {
      await completeRound(sessionId, state.id, { code_submission: { language, code } });
      onCompleted();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const recentHints = hints.slice(-3).reverse();

  return (
    <>
      {/* DSA runs at a FIXED page height (no dynamic overflow) — each column scrolls inside. */}
      <div className="grid grid-cols-1 items-stretch gap-4 xl:h-[calc(100vh-7rem)] xl:grid-cols-[25fr_45fr_30fr]">
        {/* problem */}
        <QuestionPanel question={q} maxExamples={2} />

        {/* editor (fills) + actions */}
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="min-h-0 flex-1">
            <CodeEditor language={language} code={code} onLanguageChange={onLang} onCodeChange={onCodeChange} fill lockPaste />
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <CompileButton compile={compile} onRun={doCompileCheck} onView={() => setShowCompile(true)} disabled={!!busy} />
            <button
              onClick={askHint}
              disabled={!connected || hintCooling || !!busy}
              title="Ask the interviewer for a hint — this counts against your score"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-700 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
            >
              💡 {hintCooling ? "Asked…" : "I'm stuck"}
            </button>
            <button
              onClick={() => setConfirmEnd(true)}
              disabled={!!busy || gate > 0}
              title={gate > 0 ? "You can end the round after 20% of the time" : undefined}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 px-4 py-1.5 text-sm font-semibold text-rose-600 transition hover:bg-rose-500 hover:text-white disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-rose-400 dark:hover:text-white dark:disabled:border-white/10 dark:disabled:text-gray-600"
            >
              {gate > 0 ? `End in ${formatClock(gate)}` : busy === "end" ? "Ending…" : "End round"}
            </button>
          </div>

          {error && <p className="shrink-0 text-sm text-rose-500 dark:text-rose-400">{error}</p>}
        </div>

        {/* conversation: live status · voice · recent hints */}
        <div className="flex min-h-0 flex-col gap-3">
          <div className="flex shrink-0 items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Conversation</span>
            {connected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                </span>
                Live
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
                Connecting…
              </span>
            )}
          </div>

          <div className="shrink-0">
            <VoicePanel
              agentCaption={agentMessage?.text ?? ""}
              agentFinal={agentMessage?.final ?? true}
              onSubmit={handleVoiceSubmit}
              disabled={!connected}
              thinking={thinking}
              notice={socketError}
              interviewer={interviewer}
            />
          </div>

          {recentHints.length > 0 && (
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                <span>💡 Hints used: {hints.length}</span>
                <span className="font-medium normal-case tracking-normal text-gray-400">affects your score</span>
              </div>
              <div className="space-y-2">
                {recentHints.map((h, i) => (
                  <div
                    key={hints.length - i}
                    className="rounded-lg border border-amber-500/20 bg-amber-500/[0.06] p-2.5 text-xs leading-relaxed text-gray-700 dark:text-amber-100/90"
                  >
                    {h}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <HintToast toast={toast} onClose={() => setToast(null)} />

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
              <li>• This submits the code you have right now and finishes the round.</li>
              <li>• Once ended, the round is <strong className="text-gray-900 dark:text-white">locked</strong>. You can't reopen or redo it.</li>
              <li>• You can end even if the problem isn't fully solved. You'll move on with whatever you've written, just like a real interview loop.</li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmEnd(false)}
                disabled={!!busy}
                className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
              >
                Keep working
              </button>
              <button
                onClick={doEnd}
                disabled={!!busy}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
              >
                {busy === "end" ? "Ending…" : "End round"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCompile && compile.status === "failed" && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowCompile(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-gray-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-semibold text-rose-600 dark:text-rose-400">
                <XIcon className="h-4 w-4" /> Compilation errors
              </h3>
              <button
                onClick={() => setShowCompile(false)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/5 dark:hover:bg-white/10"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <pre className="scrollbar-thin mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-black/[0.03] p-3 font-mono text-xs leading-relaxed text-rose-600 dark:bg-white/[0.04] dark:text-rose-300">
              {compile.error}
            </pre>
          </div>
        </div>
      )}
    </>
  );
}

function CompileButton({
  compile,
  onRun,
  onView,
  disabled,
}: {
  compile: CompileState;
  onRun: () => void;
  onView: () => void;
  disabled: boolean;
}) {
  if (compile.status === "running") {
    return (
      <button disabled className={SECONDARY_BTN}>
        Compiling…
      </button>
    );
  }
  if (compile.status === "passed") {
    return (
      <button
        onClick={onRun}
        disabled={disabled}
        title="Re-run compile check"
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-sm font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
      >
        <CheckIcon className="h-4 w-4" /> Compilation passed
      </button>
    );
  }
  if (compile.status === "failed") {
    return (
      <div className="inline-flex items-center gap-1.5">
        <button
          onClick={onRun}
          disabled={disabled}
          title="Click to re-run the compile check"
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-sm font-medium text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
        >
          <RetryIcon className="h-4 w-4" /> Compilation failed
        </button>
        <button
          onClick={onView}
          title="View compiler errors"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/40 text-sm font-bold text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-300"
        >
          ?
        </button>
      </div>
    );
  }
  return (
    <button onClick={onRun} disabled={disabled} className={SECONDARY_BTN}>
      Compile check
    </button>
  );
}
