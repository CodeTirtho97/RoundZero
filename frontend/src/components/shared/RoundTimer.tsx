// Countdown display. Turns amber under 5 min, red under 1 min.
import { formatClock, useTimer } from "../../hooks/useTimer";

interface RoundTimerProps {
  deadline: number | null;
  onExpire?: () => void;
}

export default function RoundTimer({ deadline, onExpire }: RoundTimerProps) {
  const remaining = useTimer(deadline, onExpire);
  if (!deadline) return null;

  const color =
    remaining <= 60
      ? "text-rose-500 dark:text-rose-400"
      : remaining <= 300
        ? "text-amber-600 dark:text-amber-400"
        : "text-gray-700 dark:text-gray-200";

  return (
    <div className={`font-mono text-lg tabular-nums ${color}`} title="Server-side timer">
      ⏱ {formatClock(remaining)}
    </div>
  );
}
