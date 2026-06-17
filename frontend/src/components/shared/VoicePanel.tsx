// Dual caption display — interviewer (TTS) + candidate (STT push-to-talk).
//
// Self-contained voice UI: speaks each new interviewer line via Kokoro/fallback,
// captures the candidate's spoken answer, shows the corrected transcript as an
// editable preview, and emits it on send. Wiring to the round WebSocket lives in
// the parent (the interview page) via `onSubmit`.
import { useEffect, useRef } from "react";

import { useTTS } from "../../hooks/useTTS";
import { useVoice } from "../../hooks/useVoice";

interface VoicePanelProps {
  /** Latest interviewer line — spoken aloud and shown as the top caption. */
  agentCaption?: string;
  /** Called with the candidate's confirmed transcript. */
  onSubmit: (text: string) => void;
  disabled?: boolean;
}

export default function VoicePanel({ agentCaption = "", onSubmit, disabled = false }: VoicePanelProps) {
  const voice = useVoice();
  const tts = useTTS();
  const spokenRef = useRef("");

  // Speak each new interviewer line exactly once.
  useEffect(() => {
    if (agentCaption && agentCaption !== spokenRef.current) {
      spokenRef.current = agentCaption;
      void tts.speak(agentCaption);
    }
  }, [agentCaption, tts]);

  const handleSend = () => {
    const text = voice.transcript.trim();
    if (!text) return;
    onSubmit(text);
    voice.reset();
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-gray-900 p-4 text-white">
      {/* Interviewer caption */}
      <div className="min-h-[3rem] rounded-lg bg-gray-800 p-3">
        <div className="mb-1 flex items-center gap-2 text-xs uppercase tracking-wide text-gray-400">
          Interviewer
          {tts.speaking && <span className="text-emerald-400">● speaking</span>}
          {tts.engine === "speech" && (
            <span className="text-amber-400" title="Kokoro not ready — using the OS voice">
              fallback voice
            </span>
          )}
        </div>
        <p className="text-sm text-gray-100">{agentCaption || "…"}</p>
      </div>

      {/* Candidate caption / editable preview */}
      <div className="min-h-[3rem] rounded-lg bg-gray-800 p-3">
        <div className="mb-1 flex items-center gap-2 text-xs uppercase tracking-wide text-gray-400">
          You
          {voice.listening && <span className="text-rose-400">● listening</span>}
        </div>
        {voice.supported ? (
          <textarea
            className="w-full resize-none bg-transparent text-sm text-gray-100 outline-none"
            rows={2}
            placeholder="Hold the mic to speak, then review & edit before sending…"
            value={voice.listening ? voice.transcript || voice.interim : voice.transcript}
            onChange={(e) => voice.setTranscript(e.target.value)}
            disabled={disabled}
          />
        ) : (
          <p className="text-sm text-amber-400">
            Voice input needs Chrome or Safari. You can still type your answer below.
          </p>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3">
        {voice.supported && (
          <button
            type="button"
            disabled={disabled}
            onPointerDown={voice.start}
            onPointerUp={voice.stop}
            onPointerLeave={() => voice.listening && voice.stop()}
            className={`select-none rounded-lg px-4 py-2 text-sm font-medium transition ${
              voice.listening ? "bg-rose-600" : "bg-indigo-600 hover:bg-indigo-500"
            } disabled:opacity-50`}
          >
            {voice.listening ? "Release to stop" : "Hold to talk"}
          </button>
        )}
        <button
          type="button"
          onClick={handleSend}
          disabled={disabled || !voice.transcript.trim()}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium hover:bg-emerald-500 disabled:opacity-50"
        >
          Send
        </button>
        {voice.transcript && (
          <button
            type="button"
            onClick={voice.reset}
            className="text-sm text-gray-400 hover:text-gray-200"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
