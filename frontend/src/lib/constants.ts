// App-wide constants: API/WS endpoints, Kokoro model config, auth token access.

const ENV = (import.meta as unknown as { env?: Record<string, string> }).env ?? {};

export const API_BASE_URL = ENV.VITE_API_URL ?? "http://localhost:8000";

// logo.dev publishable token (safe to ship client-side). Override via VITE_LOGODEV_TOKEN.
export const LOGODEV_TOKEN = ENV.VITE_LOGODEV_TOKEN ?? "pk_PhkOUBgZQLGC9O5NGZOTiQ";

/** Append the logo.dev token (and a sensible size) to a logo URL. */
export function logoUrl(raw: string, size = 128): string {
  if (!raw) return raw;
  const sep = raw.includes("?") ? "&" : "?";
  return `${raw}${sep}token=${LOGODEV_TOKEN}&size=${size}`;
}
// ws:// from http://, wss:// from https://
export const WS_BASE_URL = API_BASE_URL.replace(/^http/, "ws");

// Kokoro-js TTS (browser WASM). q4 ≈ 250MB, cached in IndexedDB after first load.
export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_DTYPE = "q4" as const;
export const KOKORO_VOICE = "af_heart"; // default voice (see kokoro-js VOICES)

// Environment — true in a production build (`vite build`), false in `vite dev`.
// Drives the strict "exam-mode" behaviours below so dev testing stays frictionless.
export const IS_PROD = import.meta.env.PROD === true;

// Dev escape hatch: force exam-mode on in `vite dev` with VITE_EXAM_MODE=1 (or "true")
// so fullscreen, proctoring, paste-lock and the submit gate can be tested without a prod build.
const EXAM_MODE_OVERRIDE = ENV.VITE_EXAM_MODE === "1" || ENV.VITE_EXAM_MODE === "true";

// Exam-mode (production, or dev override): fullscreen + proctoring + paste-lock + timed gate.
export const EXAM_MODE_ENFORCED = IS_PROD || EXAM_MODE_OVERRIDE;
// Fraction of a round's time before Submit/End unlocks (0 = no gate).
export const SUBMIT_GATE_FRACTION = EXAM_MODE_ENFORCED ? 0.2 : 0;

const TOKEN_KEY = "rz_token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable (private mode) — ignore */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}
