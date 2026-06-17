// App-wide constants: API/WS endpoints, Kokoro model config, auth token access.

const API_FROM_ENV = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL;

export const API_BASE_URL = API_FROM_ENV ?? "http://localhost:8000";
// ws:// from http://, wss:// from https://
export const WS_BASE_URL = API_BASE_URL.replace(/^http/, "ws");

// Kokoro-js TTS (browser WASM). q4 ≈ 250MB, cached in IndexedDB after first load.
export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_DTYPE = "q4" as const;
export const KOKORO_VOICE = "af_heart"; // default voice (see kokoro-js VOICES)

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
