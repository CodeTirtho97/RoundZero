/// <reference lib="webworker" />
// Kokoro TTS Web Worker — model load + synthesis run here, OFF the main thread, so
// generating speech never freezes the UI (the cause of the "Page Unresponsive" alert).
// Protocol:
//   main → worker: {type:"init"} | {type:"generate", id, text}
//   worker → main: {type:"progress", progress} | {type:"ready"} | {type:"error", error}
//                  {type:"audio", id, pcm, samplingRate} | {type:"audio-error", id, error}
import { KokoroTTS } from "kokoro-js";

import { KOKORO_DTYPE, KOKORO_MODEL_ID, KOKORO_VOICE } from "./constants";

declare const self: DedicatedWorkerGlobalScope;

let ttsPromise: Promise<KokoroTTS> | null = null;

function load(): Promise<KokoroTTS> {
  if (!ttsPromise) {
    ttsPromise = KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype: KOKORO_DTYPE,
      device: "wasm",
      progress_callback: (p: { status?: string; progress?: number }) => {
        if (p?.status === "progress" && typeof p.progress === "number") {
          self.postMessage({ type: "progress", progress: Math.min(100, Math.round(p.progress)) });
        }
      },
    } as Parameters<typeof KokoroTTS.from_pretrained>[1]);
  }
  return ttsPromise;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data as { type: string; id?: number; text?: string; voice?: string };

  if (msg.type === "init") {
    try {
      const tts = await load();
      // Warm up the inference graph so the first real generate is fast too — in the worker,
      // so it doesn't block the main thread.
      try {
        await tts.generate("Hello.", { voice: KOKORO_VOICE });
      } catch {
        /* warmup is best-effort */
      }
      self.postMessage({ type: "ready" });
    } catch (err) {
      self.postMessage({ type: "error", error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.type === "generate" && msg.text != null && msg.id != null) {
    try {
      const tts = await load();
      // kokoro-js types `voice` as a strict literal union; the id arrives as a plain string
      // from the main thread, so cast the options through to satisfy the signature.
      const out = await tts.generate(msg.text, {
        voice: msg.voice || KOKORO_VOICE,
      } as Parameters<typeof tts.generate>[1]);
      const pcm: Float32Array = out.audio;
      // Transfer the PCM buffer (zero-copy) back to the main thread for playback.
      self.postMessage({ type: "audio", id: msg.id, pcm, samplingRate: out.sampling_rate }, [
        pcm.buffer,
      ]);
    } catch (err) {
      self.postMessage({
        type: "audio-error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
