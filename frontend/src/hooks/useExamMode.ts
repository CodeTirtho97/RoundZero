// Best-effort proctoring for a live round. Browsers can't truly trap the user
// (Esc always exits fullscreen, tab switches can't be blocked), so we DETECT and
// react: count violations, expose `outOfBounds` to render a blocking overlay, and
// warn before unload. Active only while a round is in progress.
import { useCallback, useEffect, useState } from "react";

function isFullscreen() {
  return !!document.fullscreenElement;
}

export function useExamMode(active: boolean) {
  const [violations, setViolations] = useState(0);
  const [outOfBounds, setOutOfBounds] = useState(false);

  const enterFullscreen = useCallback(() => {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);

  useEffect(() => {
    if (!active) return;

    let prevBad = false;
    const evaluate = () => {
      const bad = document.hidden || !isFullscreen();
      if (bad && !prevBad) setViolations((v) => v + 1);
      prevBad = bad;
      setOutOfBounds(bad);
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    document.addEventListener("fullscreenchange", evaluate);
    document.addEventListener("visibilitychange", evaluate);
    window.addEventListener("beforeunload", beforeUnload);

    // don't count the brief pre-fullscreen moment as a violation
    prevBad = false;
    setOutOfBounds(document.hidden || !isFullscreen());

    return () => {
      document.removeEventListener("fullscreenchange", evaluate);
      document.removeEventListener("visibilitychange", evaluate);
      window.removeEventListener("beforeunload", beforeUnload);
      if (isFullscreen()) document.exitFullscreen?.().catch(() => {});
    };
  }, [active]);

  return { violations, outOfBounds, enterFullscreen };
}
