// Hero — headline + CTAs + a looping, scripted "live interview" demo panel.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useAuthStore } from "../../store/authStore";

const CODE = [
  "def two_sum(nums, target):",
  "    seen = {}",
  "    for i, n in enumerate(nums):",
  "        need = target - n",
  "        if need in seen:",
  "            return [seen[need], i]",
];

const SCRIPT = [
  { say: "Walk me through your approach.", speaking: true, lines: 0, hint: false },
  { say: "Walk me through your approach.", speaking: false, lines: 1, hint: false },
  { say: "", speaking: false, lines: 2, hint: false },
  { say: "", speaking: false, lines: 3, hint: true },
  { say: "Nice. What's the time complexity?", speaking: true, lines: 5, hint: true },
  { say: "Nice. What's the time complexity?", speaking: false, lines: 6, hint: true },
];

function Waveform({ active }: { active: boolean }) {
  return (
    <div className="flex h-5 items-end gap-0.5">
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <span
          key={i}
          className={`w-1 rounded-full bg-amber-400 ${active ? "wave-bar" : ""}`}
          style={{ height: "100%", animationDelay: `${i * 0.12}s`, transform: active ? undefined : "scaleY(0.3)" }}
        />
      ))}
    </div>
  );
}

export default function Hero() {
  const navigate = useNavigate();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setStep((s) => (s + 1) % SCRIPT.length), 2200);
    return () => clearInterval(id);
  }, []);

  const frame = SCRIPT[step];

  return (
    <section className="relative overflow-hidden px-6 pt-32 pb-20">
      <div className="pointer-events-none absolute -top-32 -left-24 h-96 w-96 rounded-full bg-amber-500/20 blur-3xl animate-float" />
      <div className="pointer-events-none absolute top-10 right-0 h-96 w-96 rounded-full bg-rose-500/20 blur-3xl animate-float-slow" />

      <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2">
        {/* copy */}
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-600 dark:text-amber-300">
            ● Voice-first AI interviewer
          </span>
          <h1 className="mt-5 text-5xl font-bold leading-tight tracking-tight text-gray-900 dark:text-white sm:text-6xl">
            Round Zero is where you{" "}
            <span className="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 bg-clip-text text-transparent animate-gradient">
              prepare
            </span>
            .
            <br />
            Round One is where you{" "}
            <span className="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 bg-clip-text text-transparent animate-gradient">
              win
            </span>
            .
          </h1>
          <p className="mt-6 max-w-md text-lg text-gray-600 dark:text-gray-400">
            The only mock interview that talks back, watches your code as you type, and runs the
            full loop for the company and level you're actually targeting.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <button
              onClick={() => navigate(isAuthenticated ? "/setup" : "/login?mode=signup")}
              className="rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-3 font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:brightness-110"
            >
              Start free
            </button>
            <a
              href="#how"
              className="rounded-lg border border-black/15 px-6 py-3 font-medium text-gray-700 transition hover:border-black/30 dark:border-white/15 dark:text-gray-200 dark:hover:border-white/30"
            >
              See how it works
            </a>
          </div>
        </div>

        {/* demo panel — a dark "device" mockup of the live room (intentional in both themes) */}
        <div className="relative">
          <div className="rounded-2xl border border-white/10 bg-gray-900 p-4 shadow-2xl">
            <div className="flex items-center gap-3 rounded-xl bg-gray-800/80 p-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-rose-500 text-sm font-bold text-white">
                AI
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] uppercase tracking-wide text-gray-500">Interviewer</div>
                <div className="truncate text-sm text-gray-100">
                  {frame.say || <span className="text-gray-600">listening…</span>}
                </div>
              </div>
              <Waveform active={frame.speaking} />
            </div>

            <div className="mt-3 rounded-xl bg-gray-950 p-3 font-mono text-[13px] leading-relaxed ring-1 ring-white/5">
              {CODE.slice(0, frame.lines).map((line, i) => (
                <div key={i} className="flex">
                  <span className="mr-3 w-4 select-none text-right text-gray-700">{i + 1}</span>
                  <span className="text-emerald-300">{line}</span>
                </div>
              ))}
              <div className="flex">
                <span className="mr-3 w-4 select-none text-right text-gray-700">{frame.lines + 1}</span>
                <span className="caret text-gray-500" />
              </div>
            </div>

            <div className={`mt-3 transition-all duration-500 ${frame.hint ? "opacity-100" : "opacity-0"}`}>
              <div className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
                💡 Hint · You're already tracking what you've seen, so use it.
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
