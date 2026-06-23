// Zustand store — the active interview session + its rounds.
import { create } from "zustand";

import type { RoundOut, RoundStateOut, SessionOut } from "../lib/types";

interface InterviewState {
  session: SessionOut | null;
  setSession: (session: SessionOut) => void;
  patchRound: (round: RoundStateOut | RoundOut) => void;
  clear: () => void;
}

export const useInterviewStore = create<InterviewState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  patchRound: (round) =>
    set((state) => {
      if (!state.session) return state;
      const rounds = state.session.rounds.map((r) =>
        r.id === round.id ? { ...r, ...round } : r
      );
      return { session: { ...state.session, rounds } };
    }),
  clear: () => set({ session: null }),
}));
