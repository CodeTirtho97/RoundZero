// Round countdown. The server owns the clock — we tick locally from the server
// `deadline` (epoch seconds) for smoothness and fire `onExpire` once at 0.
import { useEffect, useRef, useState } from "react";

export function useTimer(deadline: number | null, onExpire?: () => void) {
  const [remaining, setRemaining] = useState<number>(() =>
    deadline ? Math.max(0, Math.round(deadline - Date.now() / 1000)) : 0
  );
  const firedRef = useRef(false);

  useEffect(() => {
    firedRef.current = false;
    if (!deadline) {
      setRemaining(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.round(deadline - Date.now() / 1000));
      setRemaining(left);
      if (left <= 0 && !firedRef.current) {
        firedRef.current = true;
        onExpire?.();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // onExpire intentionally excluded — re-fire is guarded by firedRef
  }, [deadline]); // eslint-disable-line react-hooks/exhaustive-deps

  return remaining;
}

export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
