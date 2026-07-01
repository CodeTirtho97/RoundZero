// Interview room — round rail + briefing. Each round runs on its OWN route
// (/interview/:sid/round/:rid) in the same tab, so it mounts fresh + isolated.
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { apiErrorMessage } from "../lib/api";
import { logoUrl } from "../lib/constants";
import { preloadKokoro } from "../lib/kokoro";
import { ROUND_BRIEFING } from "../lib/roundBriefing";
import { roundRouteUrl, skipRound, startRound } from "../lib/rounds";
import { getSession } from "../lib/sessions";
import type { RoundOut } from "../lib/types";
import { useInterviewStore } from "../store/interviewStore";
import { useKokoroLoader } from "../hooks/useKokoroLoader";

import AtomicityModal from "../components/shared/AtomicityModal";
import ErrorState from "../components/shared/ErrorState";
import InterviewRoomLoader from "../components/shared/InterviewRoomLoader";
import PipelineView from "../components/shared/PipelineView";
import RoundBriefing from "../components/shared/RoundBriefing";
import ThemeToggle from "../components/shared/ThemeToggle";
import { ArrowRightIcon, CheckIcon, InfoIcon, LogoutIcon } from "../components/shared/icons";
import { ROUND_ICON, TYPE_LABEL } from "../components/shared/roundMeta";

const TERMINAL = new Set(["completed", "skipped"]);

export default function Interview() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const session = useInterviewStore((s) => s.session);
  const setSession = useInterviewStore((s) => s.setSession);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [modalRound, setModalRound] = useState<RoundOut | null>(null);
  const [error, setError] = useState<unknown>(null);
  const kokoro = useKokoroLoader();

  const refresh = useCallback(async () => {
    if (!sessionId) return null;
    const s = await getSession(sessionId);
    setSession(s);
    return s;
  }, [sessionId, setSession]);

  // initial load (also runs each time we return from a round route → advances the loop)
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const s = await refresh();
        if (s) {
          const current = s.rounds.find((r) => !TERMINAL.has(r.status)) ?? s.rounds[0];
          setActiveId(current?.id ?? null);
        }
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [refresh]);

  const activeRound = session?.rounds.find((r) => r.id === activeId) ?? null;
  const activeLocked =
    !!activeRound &&
    activeRound.status === "pending" &&
    !!session &&
    (session.rounds.some((x) => x.status === "in_progress") ||
      session.rounds.some((x) => x.round_order < activeRound.round_order && !TERMINAL.has(x.status)));

  // Enter a round: request fullscreen within this click gesture, then navigate to its route.
  const goToRound = (roundId: string) => {
    if (!sessionId) return;
    document.documentElement.requestFullscreen?.().catch(() => {});
    navigate(roundRouteUrl(sessionId, roundId));
  };

  const selectRound = (r: RoundOut) => {
    setActiveId(r.id);
    setError(null);
  };

  const confirmStart = async () => {
    if (!sessionId || !modalRound) return;
    const roundId = modalRound.id;
    const isVoice = !!ROUND_BRIEFING[modalRound.type]?.voice;
    // request fullscreen synchronously within the click gesture, before any await
    document.documentElement.requestFullscreen?.().catch(() => {});
    setStarting(true);
    setError(null);
    try {
      // For voice rounds, get the neural voice FULLY loaded (download + WASM init + warmup)
      // BEFORE the timer starts — so nothing hangs once the round opens. We wait for it to
      // finish rather than time out; it's a one-time download (cached in IndexedDB after).
      if (isVoice && kokoro.status !== "ready" && kokoro.status !== "error" && kokoro.status !== "unsupported") {
        await preloadKokoro().catch(() => {});
      }
      await startRound(sessionId, roundId);
      setModalRound(null);
      navigate(roundRouteUrl(sessionId, roundId));
    } catch (e) {
      // The start failed (e.g. no question available) — we never entered the round, so drop back
      // out of the fullscreen we optimistically requested in the click gesture above.
      document.exitFullscreen?.().catch(() => {});
      setError(e);
      setModalRound(null);
    } finally {
      setStarting(false);
    }
  };

  const doSkip = async (r: RoundOut) => {
    if (!sessionId) return;
    try {
      await skipRound(sessionId, r.id);
      const s = await refresh();
      if (s) setActiveId(s.rounds.find((x) => !TERMINAL.has(x.status))?.id ?? r.id);
    } catch (e) {
      setError(e);
    }
  };

  if (loading) return <InterviewRoomLoader message="Loading session…" />;
  if (!session) return <InterviewRoomLoader message={error != null ? apiErrorMessage(error) : "Session not found"} />;

  return (
    <div className="min-h-screen bg-amber-50 text-gray-900 dark:bg-gray-950 dark:text-white">
      {/* top bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-black/10 bg-white/80 px-6 py-3 backdrop-blur dark:border-white/10 dark:bg-gray-900/80">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-black/5">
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
        </div>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <button
            onClick={() => navigate("/dashboard")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-1.5 text-sm font-medium text-rose-600 transition hover:border-rose-500 hover:bg-rose-500 hover:text-white dark:text-rose-400 dark:hover:text-white"
          >
            <LogoutIcon className="h-4 w-4" />
            Exit
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 px-6 py-6 lg:grid-cols-[260px_1fr]">
        {/* rail — self-start so it sizes to its own content and the reminder card never
            shifts when the main column's height changes between rounds */}
        <aside className="self-start lg:border-r lg:border-black/10 lg:pr-6 lg:dark:border-white/10">
          <PipelineView rounds={session.rounds} activeRoundId={activeId} onSelect={selectRound} />
          {/* persistent reminder, right below the rounds list */}
          <div className="mt-5">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                <InfoIcon className="h-3.5 w-3.5" /> Keep in mind!
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-gray-600 dark:text-gray-400">
                The AI isn't perfect — treat its feedback as a{" "}
                <strong className="font-semibold text-gray-800 dark:text-gray-200">signal, not a verdict</strong>. Practice{" "}
                <strong className="font-semibold text-amber-700 dark:text-amber-300">honestly</strong> to improve, not to game
                the real interview.
              </p>
            </div>
          </div>
        </aside>

        {/* body */}
        <main>
          {error != null && <div className="mb-3"><ErrorState error={error} compact /></div>}

          {!activeRound && <p className="text-gray-500">Select a round.</p>}

          {activeRound && activeRound.status === "pending" && (
            <RoundBriefing
              round={activeRound}
              locked={activeLocked}
              onStart={() => setModalRound(activeRound)}
              onSkip={() => doSkip(activeRound)}
            />
          )}

          {activeRound && activeRound.status === "in_progress" && (
            <div className="rounded-2xl border border-black/10 bg-white p-8 text-center shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
              <h2 className="text-xl font-semibold text-gray-900 dark:text-white">
                {activeRound.label} is in progress
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-gray-500">
                You started this round. Jump back in to continue; your timer keeps running server-side.
              </p>
              <button
                onClick={() => goToRound(activeRound.id)}
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-3 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
              >
                Resume round
                <ArrowRightIcon className="h-5 w-5" />
              </button>
            </div>
          )}

          {activeRound && TERMINAL.has(activeRound.status) && (() => {
            const done = activeRound.status === "completed";
            const RoundIcon = ROUND_ICON[activeRound.type] ?? CheckIcon;
            const hasScore = done && activeRound.score != null;
            const pct = activeRound.max_score ? Math.round(((activeRound.score ?? 0) / activeRound.max_score) * 100) : 0;
            const allDone = session.rounds.every((r) => TERMINAL.has(r.status));
            return (
              <div className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
                <div className="flex items-center gap-4">
                  <span
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                      done
                        ? "bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-lg shadow-emerald-500/25"
                        : "bg-black/5 text-gray-500 dark:bg-white/10 dark:text-gray-400"
                    }`}
                  >
                    {done ? <CheckIcon className="h-6 w-6" /> : <RoundIcon className="h-6 w-6" />}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white">{activeRound.label}</h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-black/5 px-2 py-0.5 text-xs font-medium text-gray-600 dark:bg-white/10 dark:text-gray-300">
                        {TYPE_LABEL[activeRound.type] ?? activeRound.type}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                          done
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-gray-500/15 text-gray-600 dark:text-gray-300"
                        }`}
                      >
                        {done ? "Completed" : "Skipped"}
                      </span>
                    </div>
                  </div>
                </div>

                {hasScore && (
                  <div className="mt-5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-gray-500">Score</span>
                      <span className="font-semibold text-gray-900 dark:text-white">
                        {activeRound.score}/{activeRound.max_score}
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-rose-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="mt-6 border-t border-black/5 pt-4 dark:border-white/10">
                  {allDone ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-gray-500">All rounds done. Here's your full breakdown.</p>
                      <button
                        onClick={() => navigate(`/scorecard/${sessionId}`)}
                        className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
                      >
                        View scorecard
                        <ArrowRightIcon className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">Pick the next round from the list to continue.</p>
                  )}
                </div>
              </div>
            );
          })()}
        </main>
      </div>

      {modalRound && (
        <AtomicityModal
          roundLabel={modalRound.label}
          durationMinutes={modalRound.duration_minutes}
          onConfirm={confirmStart}
          onCancel={() => setModalRound(null)}
          starting={starting}
          statusText={
            ROUND_BRIEFING[modalRound.type]?.voice && kokoro.status === "loading"
              ? `Preparing the voice interviewer${kokoro.progress > 0 ? ` … ${kokoro.progress}%` : "…"}`
              : "Starting the round…"
          }
        />
      )}
    </div>
  );
}
