// Transient "you've gone quiet" nudge for the no-live-agent coding rounds. After the user
// has been inactive (no mouse / key / touch) for `idleMs`, it surfaces one rotating hint; the
// hint clears on the next activity OR after `showMs`, whichever comes first. Nothing is stored.
import { useCallback, useEffect, useRef, useState } from "react";

export function useIdleHint(hints: string[], idleMs = 4.5 * 60 * 1000, showMs = 10_000) {
  const [hint, setHint] = useState<string | null>(null);
  const lastActivity = useRef(Date.now());
  const idx = useRef(0);

  const dismiss = useCallback(() => {
    lastActivity.current = Date.now(); // re-arm the idle window so we don't re-fire immediately
    setHint(null);
  }, []);

  // Any input counts as activity: it both re-arms the timer and dismisses a showing hint.
  useEffect(() => {
    const onActivity = () => {
      lastActivity.current = Date.now();
      setHint((h) => (h ? null : h));
    };
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "wheel"] as const;
    for (const e of events) window.addEventListener(e, onActivity, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, onActivity);
    };
  }, []);

  // Poll for inactivity; show the next hint once the idle threshold is crossed.
  useEffect(() => {
    if (!hints.length) return;
    const id = setInterval(() => {
      setHint((cur) => {
        if (cur) return cur;
        if (Date.now() - lastActivity.current >= idleMs) {
          const next = hints[idx.current % hints.length];
          idx.current += 1;
          return next;
        }
        return cur;
      });
    }, 2000);
    return () => clearInterval(id);
  }, [hints, idleMs]);

  // Auto-dismiss after showMs even if the user stays perfectly still.
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(dismiss, showMs);
    return () => clearTimeout(t);
  }, [hint, showMs, dismiss]);

  return { hint, dismiss };
}
