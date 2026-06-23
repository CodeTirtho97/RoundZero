// Shared "compile check" affordance for the coding rounds — a one-click check that the code
// at least compiles (runs against empty stdin; a runtime crash still counts as "compiled").
// Used by DSA-style and Machine Coding rounds so the behaviour stays identical.
import { useCallback, useEffect, useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { runCode } from "../../lib/rounds";
import type { Language } from "../../lib/types";
import { CheckIcon, RetryIcon, XIcon } from "./icons";

export type CompileState = { status: "idle" | "running" | "passed" | "failed"; error?: string };

const SECONDARY_BTN =
  "rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-200 dark:hover:border-amber-500/40";

export function useCompileCheck(sessionId: string, roundId: string) {
  const [compile, setCompile] = useState<CompileState>({ status: "idle" });

  // A passed compile check reverts to its default state after 10s.
  useEffect(() => {
    if (compile.status !== "passed") return;
    const t = setTimeout(() => setCompile({ status: "idle" }), 10000);
    return () => clearTimeout(t);
  }, [compile.status]);

  const run = useCallback(
    async (language: Language, code: string) => {
      setCompile({ status: "running" });
      try {
        // run with empty stdin — we only care whether it COMPILES (runtime errors still "compiled").
        const res = await runCode(sessionId, roundId, { language, code, stdin: "" });
        const r = (res.runs?.[0] ?? {}) as Record<string, unknown>;
        const status = String(r.status ?? "");
        const stderr = String(r.stderr ?? r.compile_output ?? "").trim();
        // Compiled langs surface "Compilation Error"; Python/JS report syntax issues at runtime,
        // so also catch SyntaxError/IndentationError. A plain runtime crash on empty stdin still
        // counts as "compiled".
        const failed =
          /compil/i.test(status) || /\b(SyntaxError|IndentationError|TabError|ParseError)\b/.test(stderr);
        setCompile(failed ? { status: "failed", error: stderr || "Compilation failed." } : { status: "passed" });
      } catch (e) {
        setCompile({ status: "failed", error: apiErrorMessage(e) });
      }
    },
    [sessionId, roundId]
  );

  const reset = useCallback(() => setCompile({ status: "idle" }), []);
  return { compile, run, reset };
}

export function CompileButton({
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

export function CompileErrorsModal({ error, onClose }: { error: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-semibold text-rose-600 dark:text-rose-400">
            <XIcon className="h-4 w-4" /> Compilation errors
          </h3>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/5 dark:hover:bg-white/10"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-black/[0.03] p-3 font-mono text-xs leading-relaxed text-rose-600 dark:bg-white/[0.04] dark:text-rose-300">
          {error}
        </pre>
      </div>
    </div>
  );
}
