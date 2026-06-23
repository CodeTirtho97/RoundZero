import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Excalidraw 0.17's entry (node_modules/@excalidraw/excalidraw/main.js) branches on
// `process.env.IS_PREACT` / `process.env.NODE_ENV`. In the browser `process` is undefined,
// so importing it throws "process is not defined" and the lazy <Whiteboard> import fails.
// Replace IS_PREACT at build time (Vite/esbuild already inject NODE_ENV). Applied to both
// the app bundle (`define`) and the dependency pre-bundle (`optimizeDeps.esbuildOptions`).
const defineEnv = {
  "process.env.IS_PREACT": JSON.stringify("false"),
};

export default defineConfig({
  plugins: [react()],
  define: defineEnv,
  server: {
    port: 5173,
    // NOTE: we intentionally do NOT set COOP/COEP here. Cross-origin isolation lets
    // Kokoro use SharedArrayBuffer (multi-threaded WASM) — but it also SILENTLY BREAKS
    // webkitSpeechRecognition in Chromium (no transcription results). Since live
    // speech-to-text is core to the interview, we drop isolation: Kokoro falls back to
    // single-threaded WASM (a bit slower, still works) and STT works.
  },
  optimizeDeps: {
    exclude: ["kokoro-js"],
    esbuildOptions: { define: defineEnv },
  },
});
