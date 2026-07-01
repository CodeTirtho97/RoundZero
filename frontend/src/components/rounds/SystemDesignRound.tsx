// System Design round — full-height Excalidraw whiteboard + live voice interviewer.
// Mirrors the DSA round layout: prompt · workspace · conversation, each column scrolling
// inside a fixed page height. The canvas is screenshotted every 30s and sent to the
// backend, which describes it via Gemini Vision so the agent can "see" the architecture.
// Hints are request-driven (idle / AI quiet) and surfaced as a toast + recent-3 list.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useKokoroLoader } from "../../hooks/useKokoroLoader";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { useSystemDesignSocket } from "../../hooks/useWebSocket";
import { formatClock } from "../../hooks/useTimer";
import { pickPersona, roleTitle } from "../../lib/persona";
import { completeRound, type RoundBodyProps } from "../../lib/rounds";
import { HintToast, type Toast } from "../shared/HintToast";
import VoicePanel from "../shared/VoicePanel";
import Whiteboard, { type WhiteboardApi } from "../shared/Whiteboard";

// Shown when no question is assigned (e.g. live generation failed) — also handy for
// eyeballing the layout. Clearly tagged as a sample so it isn't mistaken for the real one.
const PLACEHOLDER_PROMPT = {
  title: "Design a URL shortener (TinyURL)",
  description:
    "Design a service that turns long URLs into short, unique aliases and redirects users from the short link to the original. Walk me through the API, the data model, how you generate unique keys, and how you scale the read path.",
  constraints:
    "~100M new URLs/day, read:write ≈ 100:1\nRedirect latency < 50ms (p99)\n7-char keys, collision-free\nSupport custom aliases + link expiry\nBasic click analytics",
};

const CAPTURE_MS = 30_000; // screenshot the whiteboard every 30s
const HINT_COOLDOWN_MS = 45 * 1000; // min gap between on-demand "I'm stuck" hint requests

async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return dataUrl.split(",", 2)[1] ?? ""; // strip the "data:image/png;base64," prefix
}

// Export the current Excalidraw scene to a base64 PNG, or null if empty / unavailable.
async function captureWhiteboard(api: WhiteboardApi): Promise<string | null> {
  const elements = api.getSceneElements();
  if (!elements.length) return null; // nothing drawn — skip (saves a Gemini call)
  try {
    const { exportToBlob } = await import("@excalidraw/excalidraw");
    const blob = await exportToBlob({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      elements: elements as any,
      // Export on a white, light-mode background — Gemini Vision reads dark-on-light far
      // better than our dark canvas, so the agent "sees" the architecture more reliably.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      appState: {
        ...api.getAppState(),
        exportBackground: true,
        exportWithDarkMode: false,
        viewBackgroundColor: "#ffffff",
      } as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      files: api.getFiles() as any,
      mimeType: "image/png",
      getDimensions: (w: number, h: number) => ({ width: w, height: h, scale: 1 }),
    });
    return await blobToBase64(blob);
  } catch {
    return null;
  }
}

export default function SystemDesignRound({ sessionId, state, onCompleted }: RoundBodyProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [hints, setHints] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [hintCooling, setHintCooling] = useState(false);

  const { connected, agentMessage, hint, error: socketError, sendUserMessage, sendWhiteboard, requestHint } =
    useSystemDesignSocket(state.id);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);
  useKokoroLoader(true);

  const interviewer = useMemo(() => {
    const p = pickPersona(sessionId, state.round_order);
    return { name: p.name, role: roleTitle(state.type), voice: p.voice, gender: p.gender };
  }, [sessionId, state.round_order, state.type]);

  const apiRef = useRef<WhiteboardApi | null>(null);
  const lastActivity = useRef(Date.now());
  const thinkingSince = useRef(0);
  const lastHintReq = useRef(0);

  useEffect(() => {
    if (agentMessage) lastActivity.current = Date.now();
    if (agentMessage?.final) {
      setThinking(false);
      thinkingSince.current = 0;
    }
  }, [agentMessage]);
  useEffect(() => {
    if (socketError) {
      setThinking(false);
      thinkingSince.current = 0;
    }
  }, [socketError]);

  // new hint → append (recent 3 shown) + 5s toast, skipping repeats
  const hintToastId = useRef(0);
  const lastHint = useRef<string | null>(null);
  useEffect(() => {
    if (!hint || hint === lastHint.current) return;
    lastHint.current = hint;
    setHints((h) => [...h, hint]);
    setToast({ id: ++hintToastId.current, text: hint });
  }, [hint]);

  // screenshot the whiteboard every 30s and push it for Gemini analysis
  useEffect(() => {
    if (!connected) return;
    const id = setInterval(async () => {
      const api = apiRef.current;
      if (!api) return;
      const image = await captureWhiteboard(api);
      if (image) sendWhiteboard(image);
    }, CAPTURE_MS);
    return () => clearInterval(id);
  }, [connected, sendWhiteboard]);

  // Hints are an explicit, graded "I'm stuck" lifeline (see askHint) — no auto-firing on idle.
  const askHint = useCallback(() => {
    if (!connected || hintCooling) return;
    lastActivity.current = Date.now();
    lastHintReq.current = Date.now();
    requestHint();
    setHintCooling(true);
    setTimeout(() => setHintCooling(false), HINT_COOLDOWN_MS);
  }, [connected, hintCooling, requestHint]);

  const handleVoiceSubmit = (text: string) => {
    lastActivity.current = Date.now();
    thinkingSince.current = Date.now();
    setThinking(true);
    sendUserMessage(text);
  };

  const onApi = useCallback((api: WhiteboardApi) => {
    apiRef.current = api;
  }, []);

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeRound(sessionId, state.id);
      onCompleted();
    } catch (e) {
      setError(apiErrorMessage(e));
      setConfirmEnd(false); // close the dialog so the error is visible
    } finally {
      setBusy(false);
    }
  };

  const recentHints = hints.slice(-3).reverse();

  return (
    <>
      {/* Fixed page height (like DSA). Two columns: 70% workspace (prompt + whiteboard
          stacked) and 30% conversation. */}
      <div className="grid grid-cols-1 items-stretch gap-4 xl:h-[calc(100vh-7rem)] xl:grid-cols-[70fr_30fr]">
        {/* left 70%: prompt on top (~30% height, scrolls on overflow) + whiteboard below (fills) */}
        <div className="flex min-h-0 min-w-0 flex-col gap-4">
          <div className="min-h-0 max-h-[25vh] shrink-0 overflow-auto rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.04] xl:max-h-none xl:basis-[20%]">
            {(() => {
              const q = state.question ?? PLACEHOLDER_PROMPT;
              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    {q.title && (
                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{q.title}</h3>
                    )}
                    {!state.question && (
                      <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                        Sample
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                    {q.description}
                  </p>
                  {q.constraints && (
                    <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] text-gray-500 dark:text-gray-400">
                      {q.constraints}
                    </pre>
                  )}
                </>
              );
            })()}
          </div>
          <div className="min-h-0 flex-1">
            <Whiteboard onApi={onApi} />
          </div>
        </div>

        {/* conversation: live status · voice · recent hints · end */}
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

          {/* hints take all remaining space (scroll) so the End button stays pinned bottom-right */}
          <div className="min-h-0 flex-1 overflow-auto">
            {recentHints.length > 0 && (
              <>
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
              </>
            )}
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1.5">
            {error && <p className="text-sm text-rose-500 dark:text-rose-400">{error}</p>}
            <div className="flex items-center gap-2">
              <button
                onClick={askHint}
                disabled={!connected || hintCooling || busy}
                title="Ask the interviewer for a hint — this counts against your score"
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-700 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
              >
                💡 {hintCooling ? "Asked…" : "I'm stuck"}
              </button>
              <button
                onClick={() => setConfirmEnd(true)}
                disabled={busy || gate > 0}
                title={gate > 0 ? "You can end the round after 20% of the time" : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 px-5 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-500 hover:text-white disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-rose-400 dark:hover:text-white dark:disabled:border-white/10 dark:disabled:text-gray-600"
              >
                {gate > 0 ? `End in ${formatClock(gate)}` : busy ? "Ending…" : "End round"}
              </button>
            </div>
          </div>
        </div>
      </div>

      <HintToast toast={toast} onClose={() => setToast(null)} />

      {confirmEnd && (
        <div
          className="fixed inset-0 z-[78] flex items-center justify-center bg-black/70 p-4"
          onClick={() => !busy && setConfirmEnd(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-6 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold">End this round?</h2>
            <ul className="mt-4 space-y-2 text-sm text-gray-600 dark:text-gray-300">
              <li>• This submits your whiteboard and the discussion so far, and finishes the round.</li>
              <li>• Once ended, the round is <strong className="text-gray-900 dark:text-white">locked</strong>. You can't reopen or redo it.</li>
              <li>• You can end even if the design isn't complete. You'll move on with what you have, just like a real interview loop.</li>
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
