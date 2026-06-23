// Animated "presence" for the voice interviewer — an abstract gradient orb that
// reacts to the conversation state: a calm breathing idle, an energetic pulse with
// expanding rings while speaking, and a soft dim while thinking. Asset-free, so it
// works for any company/persona. Driven by the parent's TTS / socket state.
export type OrbState = "idle" | "speaking" | "thinking";

const SIZES = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-16 w-16",
  xl: "h-28 w-28",
} as const;

export default function InterviewerOrb({
  state,
  size = "md",
}: {
  state: OrbState;
  size?: keyof typeof SIZES;
}) {
  const dim = SIZES[size];
  const core =
    state === "speaking"
      ? "animate-orb-speak"
      : state === "thinking"
        ? "animate-orb-think"
        : "animate-orb-idle";

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${dim}`}>
      {/* expanding rings while speaking */}
      {state === "speaking" && (
        <>
          <span className={`absolute inset-0 rounded-full bg-rose-500/30 animate-orb-ring`} />
          <span
            className={`absolute inset-0 rounded-full bg-amber-400/30 animate-orb-ring`}
            style={{ animationDelay: "0.85s" }}
          />
        </>
      )}
      {/* soft glow halo */}
      <span
        className={`absolute inset-0 rounded-full bg-gradient-to-br from-amber-400 to-rose-500 blur-md transition-opacity ${
          state === "speaking" ? "opacity-60" : "opacity-30"
        }`}
      />
      {/* the orb itself */}
      <span
        className={`relative ${dim} rounded-full bg-gradient-to-br from-amber-300 via-rose-400 to-rose-500 shadow-lg shadow-rose-500/30 ring-1 ring-white/40 ${core}`}
      >
        {/* inner highlight to give it depth */}
        <span className="absolute left-1/4 top-[18%] h-1/3 w-1/3 rounded-full bg-white/50 blur-[2px]" />
      </span>
    </span>
  );
}
