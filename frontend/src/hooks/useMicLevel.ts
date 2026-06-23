// Live microphone level (0..1) for the "we're hearing you" meter. The Web Speech API
// (STT) gives no amplitude, so we open a parallel getUserMedia stream + AnalyserNode while
// the candidate is holding-to-talk and read the RMS of the waveform each frame. The stream
// is opened only while `active` and fully torn down when released, so the mic light goes
// off the moment they stop.
import { useEffect, useRef, useState } from "react";

export function useMicLevel(active: boolean): number {
  const [level, setLevel] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      setLevel(0);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let smoothed = 0;

    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const src = ctx.createMediaStreamSource(s);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128; // -1..1
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length); // 0..~1
          // Scale up (speech rarely tops ~0.3 RMS) and smooth for a calm meter.
          const target = Math.min(1, rms * 3.2);
          smoothed = smoothed * 0.7 + target * 0.3;
          setLevel(smoothed);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      })
      .catch(() => {
        /* mic denied / unavailable — meter just stays flat */
      });

    return () => {
      cancelled = true;
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
      setLevel(0);
    };
  }, [active]);

  return level;
}
