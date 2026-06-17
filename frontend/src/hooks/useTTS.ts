// Text-to-speech: Kokoro (primary) with SpeechSynthesis fallback.
//
// Kokoro is sentence-STREAMED — we consume `tts.stream(text)` which yields one
// audio chunk per sentence and schedule each chunk back-to-back on the Web Audio
// clock. This means audio for sentence 1 starts playing while sentence 2 is still
// being synthesized, avoiding the multi-second silence a single full-text
// generate() causes on low-end CPUs.
import { useCallback, useRef, useState } from "react";

import { getKokoro, getKokoroState } from "../lib/kokoro";
import { KOKORO_VOICE } from "../lib/constants";

export type TTSEngine = "kokoro" | "speech" | null;

const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;

function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g);
  return (matches ?? [text]).map((s) => s.trim()).filter(Boolean);
}

export function useTTS() {
  const [speaking, setSpeaking] = useState(false);
  const [engine, setEngine] = useState<TTSEngine>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const abortRef = useRef(false);

  const stop = useCallback(() => {
    abortRef.current = true;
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
  }, []);

  const speakKokoro = useCallback(async (text: string) => {
    const tts = await getKokoro();
    const Ctx = window.AudioContext;
    const ctx = ctxRef.current ?? new Ctx();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();

    let playHead = ctx.currentTime;
    let last: AudioBufferSourceNode | null = null;

    for await (const { audio } of tts.stream(text, { voice: KOKORO_VOICE })) {
      if (abortRef.current) break;
      const pcm = audio.audio;
      const buffer = ctx.createBuffer(1, pcm.length, audio.sampling_rate);
      // .set (not copyToChannel) sidesteps the Float32Array<ArrayBufferLike> vs
      // <ArrayBuffer> generic mismatch when SharedArrayBuffer types are in scope.
      buffer.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, playHead);
      src.start(startAt);
      playHead = startAt + buffer.duration;
      sourcesRef.current.push(src);
      last = src;
    }

    // resolve when the final scheduled chunk finishes playing
    await new Promise<void>((resolve) => {
      if (!last || abortRef.current) return resolve();
      last.onended = () => resolve();
    });
  }, []);

  const speakFallback = useCallback(async (text: string) => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    for (const sentence of splitSentences(text)) {
      if (abortRef.current) break;
      await new Promise<void>((resolve) => {
        const utter = new SpeechSynthesisUtterance(sentence);
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        synth.speak(utter);
      });
    }
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!text || !text.trim()) return;
      abortRef.current = false;
      sourcesRef.current = [];
      setSpeaking(true);
      try {
        if (getKokoroState().status === "ready") {
          setEngine("kokoro");
          await speakKokoro(text);
        } else {
          setEngine("speech");
          await speakFallback(text);
        }
      } catch {
        // Kokoro failed (or unsupported) — fall back to the OS voice.
        if (!abortRef.current) {
          setEngine("speech");
          await speakFallback(text);
        }
      } finally {
        setSpeaking(false);
      }
    },
    [speakKokoro, speakFallback]
  );

  return { speak, stop, speaking, engine, supported: ttsSupported };
}
