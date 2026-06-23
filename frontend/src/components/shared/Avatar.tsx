// Monogram avatar — the Teams / Meet "no photo" experience: the person's initials on a
// deterministic gradient. Clean, professional, fully offline (never 404s mid-round), and
// gender-neutral so it never contradicts the interviewer's voice. The gradient is derived
// from a seed so a given person always looks the same. `active` lights an animated ring.
import { useMemo } from "react";

const GRADIENTS: [string, string][] = [
  ["#6366f1", "#8b5cf6"], // indigo → violet
  ["#0ea5e9", "#2563eb"], // sky → blue
  ["#f59e0b", "#f43f5e"], // amber → rose
  ["#10b981", "#0ea5a4"], // emerald → teal
  ["#ec4899", "#8b5cf6"], // pink → violet
  ["#f97316", "#ef4444"], // orange → red
  ["#14b8a6", "#3b82f6"], // teal → blue
  ["#8b5cf6", "#d946ef"], // violet → fuchsia
];

function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return h >>> 0;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export default function Avatar({
  name,
  seed,
  active = false,
  activeTone = "emerald",
  className = "",
}: {
  name: string;
  seed?: string;
  active?: boolean;
  activeTone?: "emerald" | "rose";
  className?: string;
}) {
  const [c1, c2] = useMemo(() => GRADIENTS[hash(seed || name) % GRADIENTS.length], [seed, name]);
  const ring = active
    ? activeTone === "rose"
      ? "ring-4 ring-rose-400/70"
      : "ring-4 ring-emerald-400/70"
    : "ring-1 ring-black/10 dark:ring-white/15";

  return (
    <div
      className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-full shadow-lg transition ${ring} ${className}`}
      style={{ backgroundImage: `linear-gradient(135deg, ${c1}, ${c2})` }}
    >
      {/* soft top highlight for depth */}
      <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
      <span className="relative select-none text-4xl font-bold tracking-wide text-white drop-shadow-sm sm:text-5xl">
        {initials(name)}
      </span>
    </div>
  );
}
