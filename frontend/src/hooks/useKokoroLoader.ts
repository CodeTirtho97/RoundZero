// Kokoro WASM download + progress tracking (singleton-backed).
//
// Pass `autoload` to kick off the ~250MB download on mount — used on the home
// page so it overlaps the user's setup flow (see lib/kokoro.ts).
import { useCallback, useEffect, useState } from "react";

import {
  getKokoroState,
  type KokoroState,
  preloadKokoro,
  subscribeKokoro,
} from "../lib/kokoro";

export interface UseKokoroLoader extends KokoroState {
  ready: boolean;
  preload: () => void;
}

export function useKokoroLoader(autoload = false): UseKokoroLoader {
  const [state, setState] = useState<KokoroState>(getKokoroState);

  useEffect(() => subscribeKokoro(setState), []);

  const preload = useCallback(() => {
    preloadKokoro().catch(() => {
      /* errors surface via state.status === "error" */
    });
  }, []);

  useEffect(() => {
    if (autoload) preload();
  }, [autoload, preload]);

  return { ...state, ready: state.status === "ready", preload };
}
