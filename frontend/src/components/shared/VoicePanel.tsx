// Compact interviewer voice panel — used inside the DSA / System-Design side column.
//
// Shows the interviewer persona (orb + name + live state) speaking via Kokoro/fallback in a
// gender-matched voice, and captures the candidate's spoken answer with a live mic meter and
// an editable preview. All the voice plumbing lives in `useInterviewVoice`; this file is just
// the compact presentation. (The full-screen conversation rounds render their own layout.)
import { useEffect, useMemo, useRef } from "react";

import { useInterviewVoice } from "../../hooks/useInterviewVoice";
import { STT_TIPS } from "../../lib/voiceTips";
import InterviewerOrb from "./InterviewerOrb";
import { InfoIcon, MicIcon, SendIcon, XIcon } from "./icons";

// Karaoke caption: reveals the interviewer's words in sync with the audio. `ratio` (0..1)
// is playback progress; words up to that point are lit, the current word is highlighted,
// and the view auto-scrolls so the active word is always visible.
export function SpokenText({ text, ratio }: { text: string; ratio: number }) {
  const tokens = useMemo(() => text.split(/(\s+)/), [text]);
  const bounds = useMemo(() => {
    let off = 0;
    return tokens.map((t) => {
      const span: [number, number] = [off, off + t.length];
      off += t.length;
      return span;
    });
  }, [tokens]);

  const total = text.length || 1;
  const spoken = ratio * total;
  let active = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (!/^\s+$/.test(tokens[i]) && bounds[i][0] < spoken && spoken < bounds[i][1]) {
      active = i;
      break;
    }
  }

  const activeRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <p className="text-[15px] leading-relaxed">
      {tokens.map((tok, i) => {
        if (/^\s+$/.test(tok)) return <span key={i}>{tok}</span>;
        const done = bounds[i][1] <= spoken;
        const isActive = i === active;
        return (
          <span
            key={i}
            ref={isActive ? activeRef : undefined}
            className={
              isActive
                ? "rounded-sm bg-amber-400/35 text-gray-900 dark:bg-amber-400/25 dark:text-white"
                : done
                  ? "text-gray-900 dark:text-white"
                  : "text-gray-400 dark:text-gray-600"
            }
          >
            {tok}
          </span>
        );
      })}
    </p>
  );
}

// "Thinking" indicator — the glowing interviewer orb with a label beneath it. Shown centered
// in the interviewer's prompt area while a reply is being composed, then hidden once the text
// arrives. Size scales with where it's rendered (compact column vs full tile).
export function ThinkingOrb({ size = "lg" }: { size?: "md" | "lg" }) {
  return (
    <div className="flex flex-col items-center gap-2" role="status" aria-label="Interviewer is thinking">
      <InterviewerOrb state="thinking" size={size} />
      <span className="text-[11px] font-medium text-gray-400">Thinking…</span>
    </div>
  );
}

// Live mic-level equalizer — bars rise with the candidate's voice while holding to talk.
export function MicMeter({ level, big = false }: { level: number; big?: boolean }) {
  const factors = [0.55, 0.85, 1, 0.85, 0.55];
  return (
    <span className={`flex items-end gap-0.5 ${big ? "h-5" : "h-3.5"}`} aria-hidden>
      {factors.map((f, i) => (
        <span
          key={i}
          className={`rounded-full bg-rose-500 transition-[height] duration-75 ease-out ${big ? "w-1" : "w-[3px]"}`}
          style={{ height: `${Math.max(15, Math.min(100, level * f * 140))}%` }}
        />
      ))}
    </span>
  );
}

export interface InterviewerPersona {
  name: string;
  role: string;
  voice: string; // kokoro-js voice id (gender-matched to the name)
  gender: "female" | "male";
}

interface VoicePanelProps {
  /** Latest interviewer line — spoken aloud and shown as the top caption. */
  agentCaption?: string;
  /** Shown (greyed) before the interviewer's first line arrives. NEVER spoken. */
  placeholder?: string;
  /** Called with the candidate's confirmed transcript. */
  onSubmit: (text: string) => void;
  disabled?: boolean;
  /** True while waiting for the interviewer's reply to the candidate's last turn. */
  thinking?: boolean;
  /** Connection/agent error to surface to the candidate. */
  notice?: string | null;
  /** True once the streamed reply is complete — TTS speaks only then (not on partials). */
  agentFinal?: boolean;
  /** Interviewer identity — drives the name shown and the gender-matched TTS voice. */
  interviewer?: InterviewerPersona;
  className?: string;
}

export default function VoicePanel({
  agentCaption = "",
  placeholder = "",
  onSubmit,
  disabled = false,
  thinking = false,
  notice = null,
  agentFinal = true,
  interviewer,
  className = "",
}: VoicePanelProps) {
  const v = useInterviewVoice({
    agentCaption,
    agentFinal,
    disabled,
    thinking,
    voiceId: interviewer?.voice,
    gender: interviewer?.gender,
  });
  const { voice, tts, kokoro, micLevel, synthing, orbState } = v;

  const startTalk = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    v.begin();
  };
  const stopTalk = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    v.finish();
  };

  const stateLabel =
    orbState === "speaking" ? "Speaking…" : orbState === "thinking" ? "Thinking…" : "Listening for your answer";

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.04] ${className}`}
    >
      {/* Interviewer — persona header (orb + name + live state) over a scrollable body. */}
      <div className="flex flex-col overflow-hidden rounded-xl border border-black/5 bg-black/[0.03] dark:border-white/5 dark:bg-white/[0.03]">
        <div className="flex shrink-0 items-center gap-3 px-3.5 pt-3.5">
          <InterviewerOrb state={orbState} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                {interviewer?.name ?? "Interviewer"}
              </span>
              {tts.engine === "speech" && (
                <span
                  className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400"
                  title="Neural voice not ready, using the OS voice"
                >
                  browser voice
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
              {interviewer?.role && (
                <>
                  <span className="font-medium">{interviewer.role}</span>
                  <span className="text-gray-300 dark:text-gray-600">·</span>
                </>
              )}
              <span
                className={
                  orbState === "speaking" ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-gray-500"
                }
              >
                {stateLabel}
              </span>
            </div>
          </div>
        </div>
        <div className="max-h-60 min-h-[4rem] overflow-auto px-3.5 pb-3.5 pt-2.5">
          {thinking || synthing ? (
            <div className="flex justify-center py-1">
              <ThinkingOrb size="md" />
            </div>
          ) : tts.current ? (
            <SpokenText text={tts.current} ratio={tts.playing ? tts.spokenRatio : 1} />
          ) : agentCaption ? (
            <p className="text-[15px] leading-relaxed text-gray-900 dark:text-white">{agentCaption}</p>
          ) : (
            <p className="text-[15px] italic leading-relaxed text-gray-400 dark:text-gray-500">{placeholder || "…"}</p>
          )}
        </div>
      </div>

      {/* Voice-engine status / errors */}
      {kokoro.status === "loading" && (
        <p className="text-[11px] text-gray-500">
          Preparing neural voice{kokoro.progress > 0 ? `… ${kokoro.progress}%` : "…"}
        </p>
      )}
      {kokoro.status === "error" && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">
          Neural voice couldn't load, using the browser voice.{kokoro.error ? ` (${kokoro.error})` : ""}
        </p>
      )}
      {notice && <p className="text-[11px] text-rose-500 dark:text-rose-400">{notice}</p>}

      {/* You — header (with a live mic meter) + scrollable transcript preview. */}
      <div className="flex flex-col overflow-hidden rounded-xl border border-black/5 bg-black/[0.03] dark:border-white/5 dark:bg-white/[0.03]">
        <div className="flex shrink-0 items-center gap-2 px-3.5 pt-3 text-[10px] font-semibold uppercase tracking-widest text-gray-500">
          You
          {voice.listening && (
            <span className="inline-flex items-center gap-1.5 text-rose-500 dark:text-rose-400">
              <MicMeter level={micLevel} />
              listening
            </span>
          )}
        </div>
        <div className="px-3.5 pb-3.5 pt-1.5">
          {voice.supported ? (
            <textarea
              className="w-full resize-none bg-transparent text-sm leading-relaxed text-gray-800 outline-none placeholder:italic placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-600"
              rows={5}
              placeholder="Hold the mic (or the spacebar) to speak, then review & edit before sending…"
              value={voice.listening ? voice.transcript || voice.interim : voice.transcript}
              onChange={(e) => voice.setTranscript(e.target.value)}
            />
          ) : (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              Voice input needs Chrome or Safari. You can still type your answer below.
            </p>
          )}
        </div>
      </div>

      {/* Controls (relative so the speaking tip can float above without shifting the buttons) */}
      <div className="relative flex flex-wrap items-start gap-2">
        {/* STT accuracy tip — floats above the controls; auto-opens + rotates on each hold. */}
        {v.tipOpen && v.tipIdx >= 0 && (
          <div className="animate-toast-in absolute bottom-full left-0 right-0 z-10 mb-2 flex items-start gap-2 rounded-lg border border-sky-500/30 bg-white p-2.5 text-xs shadow-lg dark:bg-gray-900">
            <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
            <p className="flex-1 leading-relaxed text-gray-700 dark:text-gray-200">{STT_TIPS[v.tipIdx]}</p>
            <button
              onClick={() => v.setTipOpen(false)}
              aria-label="Dismiss tip"
              className="shrink-0 text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {voice.supported && (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onPointerDown={startTalk}
              onPointerUp={stopTalk}
              disabled={disabled}
              className={`inline-flex w-full select-none touch-none items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 ${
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
          onClick={() => v.send(onSubmit)}
          disabled={disabled || !voice.transcript.trim()}
          className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-black/10 disabled:bg-transparent disabled:text-gray-400 dark:text-emerald-300 dark:disabled:border-white/10 dark:disabled:text-gray-600"
        >
          <SendIcon className="h-4 w-4" />
          Send
        </button>
        {voice.transcript && (
          <button
            type="button"
            onClick={voice.reset}
            className="self-center text-sm text-gray-500 transition hover:text-gray-800 dark:hover:text-gray-200"
          >
            Clear
          </button>
        )}
      </div>

      {voice.error && <p className="text-xs text-amber-600 dark:text-amber-400">{voice.error}</p>}
    </div>
  );
}
