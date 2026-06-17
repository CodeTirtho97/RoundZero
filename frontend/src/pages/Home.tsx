// Landing page. Kicks off the Kokoro TTS preload on mount so the ~250MB model
// downloads during the user's natural setup flow, not when the first round starts.
import { useKokoroLoader } from "../hooks/useKokoroLoader";

export default function Home() {
  const kokoro = useKokoroLoader(true); // autoload = preload on mount

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-950 text-white">
      <div className="text-center">
        <h1 className="text-5xl font-bold tracking-tight">RoundZero</h1>
        <p className="mt-3 text-lg text-gray-400">
          Round Zero is where you prepare. Round One is where you win.
        </p>

        <button
          type="button"
          className="mt-8 rounded-lg bg-indigo-600 px-6 py-3 font-medium hover:bg-indigo-500"
        >
          Start a mock interview
        </button>
      </div>

      {/* Subtle voice-engine preload indicator */}
      <div className="absolute bottom-6 text-xs text-gray-500" aria-live="polite">
        {kokoro.status === "loading" && <>Preparing voice engine… {kokoro.progress}%</>}
        {kokoro.status === "ready" && <>Voice engine ready</>}
        {kokoro.status === "unsupported" && <>Voice will use your browser's built-in speech</>}
        {kokoro.status === "error" && <>Voice engine unavailable — using browser speech</>}
      </div>
    </div>
  );
}
