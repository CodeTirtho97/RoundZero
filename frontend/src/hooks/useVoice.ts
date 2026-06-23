// Web Speech API (STT) — push-to-talk with interim captions.
//
// Flow: hold to talk -> interim + final transcripts accumulate -> the post-STT
// correction map is applied -> the corrected text is shown as an editable PREVIEW
// the candidate confirms before it's sent. Only Chrome & Safari implement the
// Web Speech API (Firefox does not); `supported` reflects that.
import { useCallback, useRef, useState } from "react";

import { applyCorrections } from "../lib/sttCorrections";

function getRecognitionCtor(): { new (): SpeechRecognition } | undefined {
  if (typeof window === "undefined") return undefined;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition;
}

export const sttSupported = !!getRecognitionCtor();

// Map raw SpeechRecognition error codes to a candidate-friendly message.
function errorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is blocked — allow it in your browser, or type your answer below.";
    case "network":
      return "Speech recognition needs network access and isn't available in this browser (Brave blocks it). Try Chrome, or type your answer below.";
    case "no-speech":
      return "Didn't catch that — hold the mic and speak, or type your answer below.";
    default:
      return "Voice input isn't working in this browser. Try Chrome, or type your answer below.";
  }
}

export function useVoice() {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [transcript, setTranscript] = useState(""); // corrected preview (editable)
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const finalRawRef = useRef("");

  const start = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor || recognitionRef.current) return;

    const recognition = new Ctor();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    finalRawRef.current = "";
    setInterim("");
    setError(null);

    recognition.onresult = (event) => {
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript;
        if (result.isFinal) finalRawRef.current += text + " ";
        else interimText += text;
      }
      setInterim(interimText);
      // corrections applied to the live preview, not just on stop
      setTranscript(applyCorrections((finalRawRef.current + interimText).trim()));
    };
    recognition.onerror = (event) => {
      const code = (event as unknown as { error?: string }).error ?? "";
      // "aborted"/"no-speech" on a quick tap aren't worth surfacing as failures
      if (code && code !== "aborted") setError(errorMessage(code));
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      setInterim("");
      setTranscript(applyCorrections(finalRawRef.current.trim()));
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      // start() throws if called too quickly / unsupported — degrade gracefully
      setListening(false);
      setError(errorMessage("default"));
      recognitionRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const reset = useCallback(() => {
    finalRawRef.current = "";
    setInterim("");
    setTranscript("");
  }, []);

  return {
    supported: sttSupported,
    listening,
    interim,
    transcript,
    error,
    setTranscript, // candidate can edit the preview before sending
    start,
    stop,
    reset,
  };
}
