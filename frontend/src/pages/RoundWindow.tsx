// Single round on its own same-tab route (/interview/:sid/round/:rid). Mounts fresh per
// round, runs fullscreen, and navigates back to the room on completion (which advances).
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { apiErrorMessage } from "../lib/api";
import { logoUrl } from "../lib/constants";
import { getRoundState } from "../lib/rounds";
import { getSession } from "../lib/sessions";
import type { RoundStateOut, SessionOut } from "../lib/types";

import ErrorState from "../components/shared/ErrorState";
import ExamGuard from "../components/shared/ExamGuard";
import InstructionsModal from "../components/shared/InstructionsModal";
import InterviewRoomLoader from "../components/shared/InterviewRoomLoader";
import RoundBody from "../components/shared/RoundBody";
import RoundTimer from "../components/shared/RoundTimer";
import ThemeToggle from "../components/shared/ThemeToggle";
import { InfoIcon, MaximizeIcon, MinimizeIcon } from "../components/shared/icons";

const TERMINAL = new Set(["completed", "skipped"]);

export default function RoundWindow() {
  const { sessionId, roundId } = useParams<{ sessionId: string; roundId: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionOut | null>(null);
  const [state, setState] = useState<RoundStateOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showInstructions, setShowInstructions] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const sync = () => setIsFullscreen(!!document.fullscreenElement);
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const enterFullscreen = () => document.documentElement.requestFullscreen?.().catch(() => {});
  const toggleFullscreen = () =>
    document.fullscreenElement ? document.exitFullscreen?.().catch(() => {}) : enterFullscreen();

  useEffect(() => {
    if (!sessionId || !roundId) return;
    (async () => {
      setLoading(true);
      try {
        const [s, st] = await Promise.all([getSession(sessionId), getRoundState(sessionId, roundId)]);
        setSession(s);
        setState(st);
      } catch (e) {
        setError(apiErrorMessage(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [sessionId, roundId]);

  const finish = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    // back to the room, which reloads and advances to the next round
    navigate(`/interview/${sessionId}`);
  }, [navigate, sessionId]);

  const onExpire = useCallback(async () => {
    if (!sessionId || !roundId) return;
    try {
      const st = await getRoundState(sessionId, roundId); // triggers OA auto-complete
      if (TERMINAL.has(st.status)) finish();
      else setState(st);
    } catch {
      /* ignore */
    }
  }, [sessionId, roundId, finish]);

  if (loading) return <InterviewRoomLoader message="Loading round…" />;
  if (!session || !state || !sessionId) return <InterviewRoomLoader message={error ?? "Round not found"} />;
  if (TERMINAL.has(state.status)) {
    return <InterviewRoomLoader message="This round is complete. You can close this window." />;
  }

  return (
    // Fixed-height flex column: the document itself never scrolls (so we avoid the flaky
    // root/viewport scrollbar in popups + fullscreen) — scrolling lives in the inner
    // container below, whose scrollbar is reliably themed.
    <div className="flex h-screen flex-col overflow-hidden bg-amber-50 text-gray-900 dark:bg-gray-950 dark:text-white">
      {/* immersive bar: company + current round · fullscreen · theme · instructions · timer */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-black/10 bg-white/80 px-6 py-3 backdrop-blur dark:border-white/10 dark:bg-gray-900/80">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-black/5">
            <img
              src={logoUrl(session.company_logo, 64)}
              alt=""
              className="max-h-full max-w-full object-contain"
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
            />
          </span>
          <span className="font-semibold text-gray-900 dark:text-white">{session.company_name}</span>
          <span className="rounded-md bg-gradient-to-br from-amber-500/20 to-rose-500/20 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-300">
            {session.level.toUpperCase()}
          </span>

          {/* current round */}
          <span className="hidden h-5 w-px bg-black/10 dark:bg-white/10 sm:block" />
          <span className="hidden truncate text-sm font-medium text-gray-900 dark:text-white sm:block">
            {state.label}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <button
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-gray-600 transition hover:bg-black/5 dark:border-white/15 dark:text-gray-300 dark:hover:bg-white/10"
          >
            {isFullscreen ? <MinimizeIcon className="h-4 w-4" /> : <MaximizeIcon className="h-4 w-4" />}
          </button>
          <ThemeToggle />
          <button
            onClick={() => setShowInstructions(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:border-amber-500/40 hover:text-gray-900 dark:border-white/15 dark:text-gray-200 dark:hover:text-white"
          >
            <InfoIcon className="h-4 w-4" />
            Instructions
          </button>
          {state.timer && <RoundTimer deadline={state.timer.deadline} onExpire={onExpire} />}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-6">
        {error && <div className="mb-3"><ErrorState message={error} compact /></div>}

        <ExamGuard>
          <RoundBody key={roundId} sessionId={sessionId} state={state} onCompleted={finish} level={session.level} />
        </ExamGuard>
      </div>

      {/* Explicit, attention-grabbing modal when the candidate leaves fullscreen. */}
      {!isFullscreen && (
        <div className="fixed inset-0 z-[78] flex items-center justify-center bg-gray-950/75 p-6 backdrop-blur-sm">
          <div className="animate-fs-pulse w-full max-w-md rounded-2xl border-2 border-rose-500/50 bg-white p-7 text-center dark:bg-gray-900">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
              <MaximizeIcon className="h-7 w-7" />
            </span>
            <h2 className="mt-4 text-xl font-bold text-gray-900 dark:text-white">You left fullscreen</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-gray-600 dark:text-gray-400">
              This round runs in fullscreen and your timer is still ticking. Jump back in to keep going.
            </p>
            <button
              onClick={enterFullscreen}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-3 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
            >
              <MaximizeIcon className="h-5 w-5" />
              Return to fullscreen
            </button>
          </div>
        </div>
      )}

      {showInstructions && (
        <InstructionsModal
          roundType={state.type}
          roundLabel={state.label}
          onClose={() => setShowInstructions(false)}
        />
      )}
    </div>
  );
}
