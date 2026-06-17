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

export function useVoice() {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [transcript, setTranscript] = useState(""); // corrected preview (editable)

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
    recognition.onerror = () => setListening(false);
    recognition.onend = () => {
      setListening(false);
      setInterim("");
      setTranscript(applyCorrections(finalRawRef.current.trim()));
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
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
    setTranscript, // candidate can edit the preview before sending
    start,
    stop,
    reset,
  };
}
