// Kokoro-js TTS — runs in a Web Worker (see kokoroWorker.ts) so the ~250MB model load
// and every synthesis happen OFF the main thread. The main thread only plays the
// returned PCM, so the UI never freezes (no more "Page Unresponsive").
//
// The browser caches the model weights in IndexedDB after the first load, so subsequent
// sessions are fast.

export type KokoroStatus = "idle" | "loading" | "ready" | "error" | "unsupported";

export interface KokoroState {
  status: KokoroStatus;
  progress: number; // 0-100 (may stay 0 if the CDN sends no content-length)
  error?: string;
}

interface AudioResult {
  pcm: Float32Array;
  samplingRate: number;
}

let worker: Worker | null = null;
let state: KokoroState = { status: "idle", progress: 0 };
const listeners = new Set<(s: KokoroState) => void>();

// in-flight generate() calls, keyed by id
const pending = new Map<number, { resolve: (v: AudioResult) => void; reject: (e: unknown) => void }>();
let nextId = 1;
// preload() callers waiting for ready/error
let readyResolvers: Array<() => void> = [];
let errorRejecters: Array<(e: unknown) => void> = [];

function setState(patch: Partial<KokoroState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l(state);
  if (state.status === "ready") {
    readyResolvers.forEach((r) => r());
    readyResolvers = [];
    errorRejecters = [];
  } else if (state.status === "error") {
    const err = new Error(state.error ?? "Kokoro failed to load");
    errorRejecters.forEach((r) => r(err));
    errorRejecters = [];
    readyResolvers = [];
  }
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
  const hasWorker = typeof Worker !== "undefined";
  const hasAudio =
    typeof AudioContext !== "undefined" ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== "undefined";
  return hasWasm && hasWorker && hasAudio;
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (!isKokoroSupported()) {
    setState({ status: "unsupported" });
    return null;
  }
  worker = new Worker(new URL("./kokoroWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as {
      type: string;
      id?: number;
      progress?: number;
      error?: string;
      pcm?: Float32Array;
      samplingRate?: number;
    };
    switch (m.type) {
      case "progress":
        if (state.status !== "ready") setState({ status: "loading", progress: m.progress ?? 0 });
        break;
      case "ready":
        setState({ status: "ready", progress: 100 });
        break;
      case "error":
        setState({ status: "error", error: m.error });
        break;
      case "audio": {
        const p = m.id != null ? pending.get(m.id) : undefined;
        if (p && m.pcm && m.samplingRate) {
          pending.delete(m.id!);
          p.resolve({ pcm: m.pcm, samplingRate: m.samplingRate });
        }
        break;
      }
      case "audio-error": {
        const p = m.id != null ? pending.get(m.id) : undefined;
        if (p) {
          pending.delete(m.id!);
          p.reject(new Error(m.error ?? "synthesis failed"));
        }
        break;
      }
    }
  };
  worker.onerror = () => setState({ status: "error", error: "voice worker crashed" });
  return worker;
}

/** Start (or await) the model load. Resolves when ready, rejects on error/unsupported. */
export function preloadKokoro(): Promise<void> {
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error("Kokoro is not supported in this browser"));
  if (state.status === "idle") {
    setState({ status: "loading", progress: 0 });
    w.postMessage({ type: "init" });
  }
  if (state.status === "ready") return Promise.resolve();
  if (state.status === "error") return Promise.reject(new Error(state.error ?? "Kokoro failed to load"));
  return new Promise<void>((resolve, reject) => {
    readyResolvers.push(resolve);
    errorRejecters.push(reject);
  });
}

/** Synthesize `text` in the worker; resolves with PCM to play on the main thread.
 *  `voice` selects the kokoro-js voice (defaults to KOKORO_VOICE in the worker). */
export function generateKokoro(text: string, voice?: string): Promise<AudioResult> {
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error("Kokoro is not supported in this browser"));
  const id = nextId++;
  return new Promise<AudioResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ type: "generate", id, text, voice });
  });
}
