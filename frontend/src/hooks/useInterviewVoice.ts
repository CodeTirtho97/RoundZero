// Shared voice plumbing for the live interviewer UIs (the compact VoicePanel and the
// full conversation room). Owns the STT capture, the gender-matched TTS playback, the live
// mic level, the rotating STT tip, and the push-to-talk handlers (hold button + spacebar) —
// so every surface behaves identically and there's a single source of truth.
import { useEffect, useRef, useState } from "react";

import type { OrbState } from "../components/shared/InterviewerOrb";
import { STT_TIPS } from "../lib/voiceTips";
import { useKokoroLoader } from "./useKokoroLoader";
import { useMicLevel } from "./useMicLevel";
import { useTTS } from "./useTTS";
import { useVoice } from "./useVoice";

interface Args {
  /** Latest interviewer line — spoken once it's final. */
  agentCaption?: string;
  /** True once the streamed reply is complete — TTS speaks only then (not on partials). */
  agentFinal?: boolean;
  /** Blocks capture (e.g. while disconnected). */
  disabled?: boolean;
  /** True while waiting for the interviewer's reply — drives the orb's "thinking" state. */
  thinking?: boolean;
  /** kokoro-js voice id (gender-matched to the interviewer). */
  voiceId?: string;
  gender?: "female" | "male";
  /** Fired with an interviewer line once it has finished being SPOKEN. */
  onAgentSpoken?: (text: string) => void;
}

export function useInterviewVoice({
  agentCaption = "",
  agentFinal = true,
  disabled = false,
  thinking = false,
  voiceId,
  gender,
  onAgentSpoken,
}: Args) {
  const voice = useVoice();
  const tts = useTTS();
  const kokoro = useKokoroLoader();
  const micLevel = useMicLevel(voice.listening);
  const spokenRef = useRef("");
  const spokenCb = useRef(onAgentSpoken);
  spokenCb.current = onAgentSpoken;
  const [tipIdx, setTipIdx] = useState(-1);
  const [tipOpen, setTipOpen] = useState(false);

  // Speak each FINAL interviewer line exactly once, then notify the parent so it can log the
  // line in step with the audio (not ahead of it).
  useEffect(() => {
    if (agentFinal && agentCaption && agentCaption !== spokenRef.current) {
      spokenRef.current = agentCaption;
      const line = agentCaption;
      void tts.speak(line, { voice: voiceId, gender }).finally(() => spokenCb.current?.(line));
    }
  }, [agentCaption, agentFinal, tts, voiceId, gender]);

  // Auto-hide the speaking tip 5s after it opens (resets when a new tip is shown).
  useEffect(() => {
    if (!tipOpen) return;
    const t = setTimeout(() => setTipOpen(false), 5000);
    return () => clearTimeout(t);
  }, [tipOpen, tipIdx]);

  const begin = () => {
    if (disabled || voice.listening) return;
    setTipIdx((p) => (p + 1) % STT_TIPS.length); // rotate the accuracy tip each time
    setTipOpen(true);
    voice.start();
  };
  const finish = () => {
    if (voice.listening) voice.stop();
  };

  // Spacebar push-to-talk — hold Space to talk, release to stop. Ignored while typing in an
  // editable field (so editing your answer with spaces still works).
  useEffect(() => {
    if (!voice.supported) return;
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || isTyping(e.target)) return;
      e.preventDefault();
      begin();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e.target)) return;
      e.preventDefault();
      finish();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
    // begin/finish close over voice.listening & disabled; re-bind when those change.
  }, [voice.supported, voice.listening, disabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (onSubmit: (text: string) => void) => {
    const text = voice.transcript.trim();
    if (!text) return;
    onSubmit(text);
    voice.reset();
  };

  const synthing = tts.speaking && !tts.playing;
  const orbState: OrbState = tts.playing ? "speaking" : thinking || synthing ? "thinking" : "idle";

  return { voice, tts, kokoro, micLevel, synthing, orbState, tipIdx, tipOpen, setTipOpen, begin, finish, send };
}
