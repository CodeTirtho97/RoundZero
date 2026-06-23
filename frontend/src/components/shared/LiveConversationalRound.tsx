// Live voice-conversation round (behavioral, technical resume, hiring manager, HR).
//
// A "meeting room" layout: the interviewer (left) and you (right) sit as two facing video
// tiles, each split into header · avatar · identity · caption. A fixed transcript rail (right,
// same height as the tiles) logs the conversation as chat bubbles — but only AFTER a line has
// actually been spoken / sent, so it never races ahead of the audio. Push-to-talk sits
// centered under the two tiles; End round stays bottom-right.
import { useEffect, useMemo, useRef, useState } from "react";

import { apiErrorMessage } from "../../lib/api";
import { useConversationSocket } from "../../hooks/useWebSocket";
import { useInterviewVoice } from "../../hooks/useInterviewVoice";
import { useKokoroLoader } from "../../hooks/useKokoroLoader";
import { useSubmitGate } from "../../hooks/useSubmitGate";
import { formatClock } from "../../hooks/useTimer";
import { interviewerDesignation, pickPersona } from "../../lib/persona";
import { completeRound, type RoundBodyProps } from "../../lib/rounds";
import { getSessionResume } from "../../lib/sessions";
import type { ParsedResume } from "../../lib/types";
import { useAuthStore } from "../../store/authStore";
import Avatar from "./Avatar";
import FloatingWindow from "./FloatingWindow";
import ResumePanel from "./ResumePanel";
import { MicMeter, SpokenText, ThinkingOrb } from "./VoicePanel";
import { FileIcon, MicIcon, SendIcon, UserIcon, UsersIcon } from "./icons";

interface Props extends RoundBodyProps {
  intro: string;
}

interface Msg {
  role: "interviewer" | "you";
  text: string;
}

const LEVEL_LABEL: Record<string, string> = { sde1: "SDE-1", sde2: "SDE-2", sde3: "SDE-3" };

export default function LiveConversationalRound({ sessionId, state, onCompleted, intro, level }: Props) {
  const [transcript, setTranscript] = useState<Msg[]>([]);
  const [thinking, setThinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Resume side-panel — only the Technical + Resume round, where the interviewer probes it.
  const isResumeRound = state.type === "technical_resume";
  const [resume, setResume] = useState<ParsedResume | null>(null);
  const [resumeOpen, setResumeOpen] = useState(false);
  useEffect(() => {
    if (!isResumeRound) return;
    getSessionResume(sessionId).then(setResume).catch(() => {});
  }, [isResumeRound, sessionId]);

  const { connected, agentMessage, error: socketError, sendUserMessage } = useConversationSocket(state.id);
  const gate = useSubmitGate(state.timer?.deadline ?? null, state.timer?.duration_seconds ?? 0);
  useKokoroLoader(true); // ensure the neural voice is loading on a direct/resumed entry

  // Stable interviewer for this round — name + gender-matched voice + a level-appropriate title.
  const persona = useMemo(() => pickPersona(sessionId, state.round_order), [sessionId, state.round_order]);
  const designation = interviewerDesignation(state.type, level);
  const levelLabel = LEVEL_LABEL[(level ?? "").toLowerCase()];

  // Candidate identity (for their tile).
  const user = useAuthStore((s) => s.user);
  const email = useAuthStore((s) => s.email);
  const candidateName = useMemo(() => {
    const full = [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();
    if (full) return full;
    const e = email ?? user?.email ?? "";
    if (e.includes("@")) return e.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
    return "You";
  }, [user, email]);

  // Log the interviewer's line only once it has actually been SPOKEN, and a "you" line on send
  // — so the transcript appears in step with the conversation, never ahead of it.
  const logInterviewer = (text: string) =>
    setTranscript((s) =>
      s[s.length - 1]?.text === text && s[s.length - 1]?.role === "interviewer" ? s : [...s, { role: "interviewer", text }]
    );

  const v = useInterviewVoice({
    agentCaption: agentMessage?.text,
    agentFinal: agentMessage?.final ?? true,
    disabled: !connected,
    thinking,
    voiceId: persona.voice,
    gender: persona.gender,
    onAgentSpoken: logInterviewer,
  });
  const { voice, tts } = v;

  // Stop the "thinking" indicator once the agent's reply is finalized (or it errors).
  useEffect(() => {
    if (agentMessage?.final) setThinking(false);
  }, [agentMessage]);
  useEffect(() => {
    if (socketError) setThinking(false);
  }, [socketError]);

  // Keep the transcript pinned to the latest turn.
  const logRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [transcript]);

  const handleSubmit = (text: string) => {
    setThinking(true);
    setTranscript((s) => [...s, { role: "you", text }]);
    sendUserMessage(text);
  };

  const startTalk = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    v.begin();
  };
  const stopTalk = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    v.finish();
  };

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeRound(sessionId, state.id);
      onCompleted();
    } catch (e) {
      setError(apiErrorMessage(e));
      setConfirmEnd(false);
    } finally {
      setBusy(false);
    }
  };

  const speaking = v.orbState === "speaking";
  // It's the candidate's turn once the interviewer has spoken and is now idle, waiting on them.
  const yourTurn = connected && !!agentMessage && !thinking && !v.synthing && !tts.playing && !voice.listening;

  const interviewerSaying =
    thinking || v.synthing ? (
      <ThinkingOrb size="lg" />
    ) : tts.current ? (
      <SpokenText text={tts.current} ratio={tts.playing ? tts.spokenRatio : 1} />
    ) : agentMessage?.text ? (
      <p className="text-[15px] leading-relaxed text-gray-900 dark:text-white">{agentMessage.text}</p>
    ) : (
      <p className="text-[15px] italic leading-relaxed text-gray-400 dark:text-gray-500">{intro}</p>
    );

  // Tile is split header[~10%] · avatar[~40%] · identity[~10%] · caption[~40%].
  const tileRows = "grid-rows-[minmax(2rem,1fr)_4fr_minmax(2.75rem,1fr)_4fr]";
  const tileBase =
    "relative grid min-h-[22rem] overflow-hidden rounded-2xl border border-black/10 dark:border-white/10 lg:min-h-0";
  const avatarArea = "flex items-center justify-center bg-slate-100 p-3 dark:bg-slate-800/50";
  const captionArea = "overflow-auto border-t border-black/5 dark:border-white/10";

  return (
    <div className="mx-auto flex h-full w-full max-w-[110rem] flex-col gap-3">
      {/* status bar */}
      <div className="flex shrink-0 items-center justify-between">
        {connected ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
            Live conversation
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
            Connecting…
          </span>
        )}
        <div className="flex items-center gap-3">
          {v.kokoro.status === "loading" && (
            <span className="text-[11px] text-gray-500">
              Preparing neural voice{v.kokoro.progress > 0 ? `… ${v.kokoro.progress}%` : "…"}
            </span>
          )}
          {tts.engine === "speech" && (
            <span className="text-[11px] text-amber-600 dark:text-amber-400" title="Neural voice not ready, using the OS voice">
              using browser voice
            </span>
          )}
          {/* Resume side-panel toggle — only the Technical + Resume round, aligned over the transcript */}
          {isResumeRound && resume && (
            <button
              onClick={() => setResumeOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold uppercase tracking-wide transition ${
                resumeOpen
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "border-black/10 text-gray-600 hover:border-amber-500/40 hover:text-gray-900 dark:border-white/15 dark:text-gray-300 dark:hover:text-white"
              }`}
            >
              <FileIcon className="h-3.5 w-3.5" />
              Resume
            </button>
          )}
        </div>
      </div>

      {/* meeting stage: interviewer | you | transcript (all equal height) · controls below the tiles */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:grid lg:grid-cols-[2fr_2fr_1fr] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-2">
        {/* Interviewer */}
        <section className={`${tileBase} ${tileRows} lg:col-start-1 lg:row-start-1`}>
          <div className="flex items-center justify-center gap-1.5 border-b border-black/5 bg-amber-500/[0.08] text-[10px] font-bold uppercase tracking-widest text-amber-700 dark:border-white/10 dark:text-amber-300">
            <UsersIcon className="h-3.5 w-3.5" /> Interviewer
          </div>
          <div className={avatarArea}>
            <Avatar name={persona.name} seed={persona.name} active={speaking} activeTone="emerald" className="h-1/2" />
          </div>
          <div className="flex flex-col items-center justify-center px-2 text-center leading-tight">
            <div className="text-sm font-semibold text-gray-900 dark:text-white">{persona.name}</div>
            <div className="text-[11px] font-medium text-gray-500">{designation}</div>
          </div>
          <div className={captionArea}>
            <div className="flex min-h-full items-center justify-center px-4 py-2.5 text-center">{interviewerSaying}</div>
          </div>
        </section>

        {/* You */}
        <section
          className={`${tileBase} ${tileRows} lg:col-start-2 lg:row-start-1 ${
            yourTurn ? "animate-turn ring-2 ring-amber-400/70" : ""
          }`}
        >
          {yourTurn && (
            <span className="absolute right-2 top-1.5 z-10 inline-flex animate-pulse items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow">
              Your turn
            </span>
          )}
          <div className="flex items-center justify-center gap-1.5 border-b border-black/5 bg-rose-500/[0.08] text-[10px] font-bold uppercase tracking-widest text-rose-600 dark:border-white/10 dark:text-rose-300">
            <UserIcon className="h-3.5 w-3.5" /> Interviewee
          </div>
          <div className={avatarArea}>
            <Avatar name={candidateName} seed={candidateName} active={voice.listening} activeTone="rose" className="h-1/2" />
          </div>
          <div className="flex flex-col items-center justify-center px-2 text-center leading-tight">
            <div className="text-sm font-semibold text-gray-900 dark:text-white">{candidateName}</div>
            <div className="text-[11px] font-medium">
              {voice.listening ? (
                <span className="inline-flex items-center gap-1.5 text-rose-500 dark:text-rose-400">
                  Listening <MicMeter level={v.micLevel} />
                </span>
              ) : (
                <span className="text-gray-500">{levelLabel ? `${levelLabel} candidate` : "Candidate"}</span>
              )}
            </div>
          </div>
          <div className="flex min-h-0 flex-col border-t border-black/5 dark:border-white/10">
            {voice.supported ? (
              <textarea
                className="min-h-0 w-full flex-1 resize-none overflow-auto bg-transparent px-4 py-2.5 text-center text-[15px] leading-relaxed text-gray-800 outline-none placeholder:italic placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-600"
                placeholder="Hold to talk, then review & edit before sending…"
                value={voice.listening ? voice.transcript || voice.interim : voice.transcript}
                onChange={(e) => voice.setTranscript(e.target.value)}
              />
            ) : (
              <p className="px-4 py-2.5 text-center text-sm text-amber-600 dark:text-amber-400">
                Voice input needs Chrome or Safari — type your answer here instead.
              </p>
            )}
          </div>
        </section>

        {/* Transcript rail — same height as the tiles, scrollable, auto-pinned to latest */}
        <aside className="flex min-h-[16rem] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white dark:border-white/10 dark:bg-white/[0.04] lg:col-start-3 lg:row-start-1 lg:ml-2 lg:min-h-0">
          <div className="shrink-0 border-b border-black/5 px-3.5 py-2.5 text-[10px] font-semibold uppercase tracking-widest text-gray-500 dark:border-white/10">
            Transcript
          </div>
          <div ref={logRef} className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
            {transcript.length === 0 ? (
              <p className="mt-6 text-center text-xs italic text-gray-400">
                The conversation will appear here as it happens.
              </p>
            ) : (
              transcript.map((m, i) =>
                m.role === "interviewer" ? (
                  <div key={i} className="flex flex-col items-start">
                    <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
                      {persona.name}
                    </div>
                    <div className="inline-block max-w-[92%] rounded-2xl rounded-tl-sm bg-black/[0.04] px-3 py-2 text-[13px] leading-relaxed text-gray-800 dark:bg-white/[0.06] dark:text-gray-100">
                      {m.text}
                    </div>
                  </div>
                ) : (
                  <div key={i} className="flex flex-col items-end">
                    <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">You</div>
                    <div className="inline-block max-w-[92%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-amber-500/15 to-rose-500/15 px-3 py-2 text-[13px] leading-relaxed text-gray-800 ring-1 ring-rose-500/15 dark:text-gray-100">
                      {m.text}
                    </div>
                  </div>
                )
              )
            )}
          </div>
        </aside>

        {/* Push-to-talk — centered under the candidate (You) tile */}
        <div className="flex items-start justify-center gap-3 lg:col-start-2 lg:row-start-2">
          {voice.supported && (
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onPointerDown={startTalk}
                onPointerUp={stopTalk}
                disabled={!connected}
                className={`inline-flex select-none touch-none items-center gap-2 rounded-xl px-7 py-3 text-sm font-semibold text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  voice.listening
                    ? "animate-pulse bg-rose-500 shadow-rose-500/30"
                    : "bg-gradient-to-r from-amber-500 to-rose-500 shadow-rose-500/25 hover:brightness-110"
                }`}
              >
                <MicIcon className="h-4 w-4" />
                {voice.listening ? "Release to stop" : "Hold to talk"}
              </button>
              <span className="text-[11px] italic text-gray-400 dark:text-gray-500">(or hold spacebar to talk)</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => v.send(handleSubmit)}
            disabled={!connected || !voice.transcript.trim()}
            className="inline-flex items-center gap-2 self-start rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-5 py-3 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-emerald-300 dark:disabled:border-white/10 dark:disabled:text-gray-600"
          >
            <SendIcon className="h-4 w-4" />
            Send
          </button>
          {voice.transcript && (
            <button
              type="button"
              onClick={voice.reset}
              className="self-start py-3 text-sm text-gray-500 transition hover:text-gray-800 dark:hover:text-gray-200"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* end-of-round */}
      <div className="flex shrink-0 items-center justify-end gap-3">
        {(error || voice.error) && <p className="text-sm text-rose-500 dark:text-rose-400">{error ?? voice.error}</p>}
        <button
          onClick={() => setConfirmEnd(true)}
          disabled={busy || gate > 0}
          title={gate > 0 ? "You can end the round after 20% of the time" : undefined}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 px-5 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-500 hover:text-white disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-rose-400 dark:hover:text-white dark:disabled:border-white/10 dark:disabled:text-gray-600"
        >
          {gate > 0 ? `End in ${formatClock(gate)}` : busy ? "Ending…" : "End round"}
        </button>
      </div>

      {/* draggable / resizable resume window (no backdrop — the round stays usable) */}
      {isResumeRound && resumeOpen && resume && (
        <FloatingWindow title="Your Resume Parsed" onClose={() => setResumeOpen(false)} initial={{ w: 440, h: 560 }}>
          <ResumePanel resume={resume} />
        </FloatingWindow>
      )}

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
              <li>• This submits the conversation so far and finishes the round.</li>
              <li>
                • Once ended, the round is <strong className="text-gray-900 dark:text-white">locked</strong>. You can't
                reopen or redo it.
              </li>
              <li>• You can end early — you'll move on with what you have, just like a real interview loop.</li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmEnd(false)}
                disabled={busy}
                className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
              >
                Keep talking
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
    </div>
  );
}
