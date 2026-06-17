// Kokoro-js TTS model: single shared download + load, with progress broadcast.
//
// The q4 model is ~250MB; we load it ONCE per session (the browser caches the
// weights in IndexedDB via transformers.js, so subsequent visits are instant).
// Preloading is kicked off on the home page mount so the download overlaps the
// user's natural setup flow rather than blocking the first interview round.
import { KokoroTTS } from "kokoro-js";

import { KOKORO_DTYPE, KOKORO_MODEL_ID } from "./constants";

export type KokoroStatus = "idle" | "loading" | "ready" | "error" | "unsupported";

export interface KokoroState {
  status: KokoroStatus;
  progress: number; // 0-100
  error?: string;
}

let instance: Promise<KokoroTTS> | null = null;
let state: KokoroState = { status: "idle", progress: 0 };
const listeners = new Set<(s: KokoroState) => void>();

function setState(patch: Partial<KokoroState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l(state);
}

export function subscribeKokoro(cb: (s: KokoroState) => void): () => void {
  listeners.add(cb);
  cb(state);
  return () => listeners.delete(cb);
}

export function getKokoroState(): KokoroState {
  return state;
}

export function isKokoroSupported(): boolean {
  if (typeof window === "undefined") return false;
  const hasWasm = typeof WebAssembly !== "undefined";
  const hasAudio =
    typeof AudioContext !== "undefined" ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== "undefined";
  return hasWasm && hasAudio;
}

/**
 * Start (or return the in-flight/cached) Kokoro load. Safe to call repeatedly —
 * the model is loaded at most once.
 */
export function preloadKokoro(): Promise<KokoroTTS> {
  if (instance) return instance;

  if (!isKokoroSupported()) {
    setState({ status: "unsupported" });
    instance = Promise.reject(new Error("Kokoro is not supported in this browser"));
    // swallow the unhandled rejection — callers handle their own errors
    instance.catch(() => {});
    return instance;
  }

  setState({ status: "loading", progress: 0 });
  instance = KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
    dtype: KOKORO_DTYPE,
    device: "wasm",
    progress_callback: (p: { status?: string; progress?: number }) => {
      if (p?.status === "progress" && typeof p.progress === "number") {
        setState({ progress: Math.min(100, Math.round(p.progress)) });
      }
    },
  })
    .then((tts) => {
      setState({ status: "ready", progress: 100 });
      return tts;
    })
    .catch((err) => {
      setState({ status: "error", error: err instanceof Error ? err.message : String(err) });
      throw err;
    });

  return instance;
}

/** Resolve the loaded model (loading it if needed). */
export const getKokoro = preloadKokoro;
