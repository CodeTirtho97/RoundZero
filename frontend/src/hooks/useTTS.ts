// Text-to-speech: Kokoro (primary, via Web Worker) with SpeechSynthesis fallback.
//
// Exposes playback progress (`spokenRatio`, `playing`, `current`) so the UI can reveal
// the interviewer's words IN SYNC with the audio (karaoke-style), instead of dumping the
// text ahead of the voice. Kokoro synthesis happens off-thread in the worker; here we
// only play the returned PCM and advance a progress clock.
import { useCallback, useEffect, useRef, useState } from "react";

import { generateKokoro, getKokoroState } from "../lib/kokoro";

export type TTSEngine = "kokoro" | "speech" | null;

export interface SpeakOptions {
  voice?: string; // kokoro-js voice id
  gender?: "female" | "male"; // hint for the browser-fallback voice
}

const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;

// Heuristic: pick a SpeechSynthesis voice that matches the requested gender, so the OS
// fallback doesn't contradict the on-screen name. Browser voices don't expose gender, so
// we match on well-known voice-name keywords; fall back to the default voice if unsure.
const FEMALE_HINTS = ["female", "samantha", "victoria", "karen", "moira", "tessa", "fiona", "zira", "susan", "linda", "heera", "google us english"];
const MALE_HINTS = ["male", "daniel", "alex", "fred", "thomas", "david", "mark", "rishi", "george", "oliver"];

function pickBrowserVoice(gender?: "female" | "male"): SpeechSynthesisVoice | null {
  if (!gender || typeof window === "undefined") return null;
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const pool = en.length ? en : voices;
  const hints = gender === "female" ? FEMALE_HINTS : MALE_HINTS;
  const anti = gender === "female" ? MALE_HINTS : FEMALE_HINTS;
  const match = pool.find((v) => {
    const n = v.name.toLowerCase();
    return hints.some((h) => n.includes(h)) && !anti.some((h) => n.includes(h));
  });
  return match ?? null;
}

export function useTTS() {
  const [speaking, setSpeaking] = useState(false); // synth OR playback in progress
  const [playing, setPlaying] = useState(false); // audio is actually playing now
  const [spokenRatio, setSpokenRatio] = useState(0); // 0..1 through `current`
  const [current, setCurrent] = useState(""); // text being / last spoken
  const [engine, setEngine] = useState<TTSEngine>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const abortRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  const stopRaf = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const stop = useCallback(() => {
    abortRef.current = true;
    stopRaf();
    for (const src of sourcesRef.current) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    sourcesRef.current = [];
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    setSpeaking(false);
    setPlaying(false);
  }, []);

  const speakKokoro = useCallback(async (text: string, voice?: string) => {
    // Synthesis runs in the worker (off the main thread) — we only play the PCM here.
    const { pcm, samplingRate } = await generateKokoro(text, voice);
    if (abortRef.current) return;

    const Ctx = window.AudioContext;
    const ctx = ctxRef.current ?? new Ctx();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();

    const buffer = ctx.createBuffer(1, pcm.length, samplingRate);
    buffer.getChannelData(0).set(pcm);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    sourcesRef.current.push(src);

    await new Promise<void>((resolve) => {
      const dur = buffer.duration || 0.01;
      const startAt = ctx.currentTime;
      setPlaying(true);
      setSpokenRatio(0);
      // advance the karaoke clock against the audio's real playback time
      const tick = () => {
        if (abortRef.current) return;
        const r = Math.min(1, (ctx.currentTime - startAt) / dur);
        setSpokenRatio(r);
        if (r < 1) rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      src.onended = () => {
        stopRaf();
        setSpokenRatio(1);
        setPlaying(false);
        resolve();
      };
      src.start();
    });
  }, []);

  const speakFallback = useCallback(async (text: string, gender?: "female" | "male") => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const len = text.length || 1;
    await new Promise<void>((resolve) => {
      const utter = new SpeechSynthesisUtterance(text);
      const v = pickBrowserVoice(gender);
      if (v) utter.voice = v;
      utter.onstart = () => {
        setPlaying(true);
        setSpokenRatio(0);
      };
      // `onboundary` fires per word with the char offset — perfect for karaoke.
      utter.onboundary = (e) => {
        if (typeof e.charIndex === "number") setSpokenRatio(Math.min(1, e.charIndex / len));
      };
      utter.onend = () => {
        setSpokenRatio(1);
        setPlaying(false);
        resolve();
      };
      utter.onerror = () => {
        setPlaying(false);
        resolve();
      };
      synth.speak(utter);
    });
  }, []);

  const speak = useCallback(
    async (text: string, opts?: SpeakOptions) => {
      if (!text || !text.trim()) return;
      abortRef.current = false;
      sourcesRef.current = [];
      setCurrent(text);
      setSpokenRatio(0);
      setSpeaking(true);
      setPlaying(false);
      try {
        if (getKokoroState().status === "ready") {
          setEngine("kokoro");
          await speakKokoro(text, opts?.voice);
        } else {
          setEngine("speech");
          await speakFallback(text, opts?.gender);
        }
      } catch {
        // Kokoro failed (or unsupported) — fall back to the OS voice.
        if (!abortRef.current) {
          setEngine("speech");
          await speakFallback(text, opts?.gender);
        }
      } finally {
        setSpeaking(false);
        setPlaying(false);
        setSpokenRatio(1);
      }
    },
    [speakKokoro, speakFallback]
  );

  // Hard stop on unmount — when the round closes, the voice must go silent immediately.
  useEffect(() => {
    return () => {
      abortRef.current = true;
      stopRaf();
      for (const src of sourcesRef.current) {
        try {
          src.stop();
        } catch {
          /* already stopped */
        }
      }
      sourcesRef.current = [];
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
      void ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
    };
  }, []);

  return { speak, stop, speaking, playing, spokenRatio, current, engine, supported: ttsSupported };
}
