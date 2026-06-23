// RoundZero logo: a gradient ring (the "zero") with an up-chevron ("level up").
// `mono` renders it in currentColor (e.g. white on a coloured panel).
interface LogoProps {
  size?: number;
  withWordmark?: boolean;
  mono?: boolean;
}

export function LogoMark({ size = 28, mono = false }: { size?: number; mono?: boolean }) {
  const stroke = mono ? "currentColor" : "url(#rzGrad)";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="rzGrad" x1="3" y1="3" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#f59e0b" />
          <stop offset="1" stopColor="#f43f5e" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16.5" r="11" fill="none" stroke={stroke} strokeWidth="3.5" />
      <path
        d="M10.5 18 L16 11 L21.5 18"
        fill="none"
        stroke={stroke}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function Logo({ size = 28, withWordmark = true, mono = false }: LogoProps) {
  return (
    <div className="flex items-center gap-2">
      <LogoMark size={size} mono={mono} />
      {withWordmark &&
        (mono ? (
          <span className="text-lg font-bold tracking-tight">RoundZero</span>
        ) : (
          <span className="text-lg font-bold tracking-tight">
            Round
            <span className="bg-gradient-to-r from-amber-500 to-rose-500 bg-clip-text text-transparent">
              Zero
            </span>
          </span>
        ))}
    </div>
  );
}
