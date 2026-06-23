// Self-dismissing Kokoro voice-engine status pill.
// Loading -> progress ring + "Preparing voice N%"; Ready -> green check +
// "Voice ready", then fades out after a few seconds. Hidden when idle/unsupported.
import { useEffect, useState } from "react";

import { useKokoroLoader } from "../../hooks/useKokoroLoader";
import { CheckIcon, MicIcon } from "./icons";

type Phase = "hidden" | "show" | "leaving";

const R = 15;
const CIRC = 2 * Math.PI * R;

export default function VoiceStatusPill() {
  const { status, progress } = useKokoroLoader();
  const [phase, setPhase] = useState<Phase>("hidden");

  useEffect(() => {
    if (status === "loading") {
      setPhase("show");
    } else if (status === "ready") {
      setPhase("show");
      const t1 = setTimeout(() => setPhase("leaving"), 2500);
      const t2 = setTimeout(() => setPhase("hidden"), 3300);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    // idle / unsupported / error -> stay hidden
  }, [status]);

  if (phase === "hidden") return null;

  const ready = status === "ready";
  const offset = CIRC * (1 - (ready ? 100 : progress) / 100);

  return (
    <div
      className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-full border border-black/10 bg-white/90 py-2 pl-2 pr-4 shadow-lg backdrop-blur transition-opacity duration-700 dark:border-white/10 dark:bg-gray-900/90 ${
        phase === "leaving" ? "opacity-0" : "opacity-100"
      }`}
    >
      <div className="relative h-9 w-9">
        <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
          <defs>
            <linearGradient id="vspGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
              <stop stopColor="#f59e0b" />
              <stop offset="1" stopColor="#f43f5e" />
            </linearGradient>
          </defs>
          <circle cx="18" cy="18" r={R} fill="none" strokeWidth="3" className="stroke-black/10 dark:stroke-white/10" />
          <circle
            cx="18"
            cy="18"
            r={R}
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            stroke={ready ? "#10b981" : "url(#vspGrad)"}
            strokeDasharray={CIRC}
            strokeDashoffset={offset}
            style={{ transition: "stroke-dashoffset 0.4s ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          {ready ? (
            <CheckIcon className="h-4 w-4 text-emerald-500" />
          ) : (
            <MicIcon className="h-4 w-4 text-amber-500" />
          )}
        </div>
      </div>
      <div className="text-xs leading-tight">
        <div className="font-medium text-gray-900 dark:text-white">
          {ready ? "Voice ready" : "Preparing voice"}
        </div>
        {!ready && <div className="text-gray-500">{progress}%</div>}
      </div>
    </div>
  );
}
