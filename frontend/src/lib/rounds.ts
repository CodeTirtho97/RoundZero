// Round lifecycle + code-execution API helpers.
import { api } from "./api";
import type { RoundStateOut, RunResult, SubmitResult } from "./types";

const base = (sessionId: string, roundId: string) =>
  `/sessions/${sessionId}/rounds/${roundId}`;

export const startRound = (s: string, r: string) =>
  api.post<RoundStateOut>(`${base(s, r)}/start`).then((x) => x.data);

export const completeRound = (s: string, r: string, body?: object) =>
  api.post<RoundStateOut>(`${base(s, r)}/complete`, body ?? {}).then((x) => x.data);

export const skipRound = (s: string, r: string) =>
  api.post<RoundStateOut>(`${base(s, r)}/skip`).then((x) => x.data);

export const getRoundState = (s: string, r: string) =>
  api.get<RoundStateOut>(base(s, r)).then((x) => x.data);

export const runCode = (
  s: string,
  r: string,
  body: { language: string; code: string; stdin?: string }
) => api.post<RunResult>(`${base(s, r)}/run`, body).then((x) => x.data);

export const submitCode = (s: string, r: string, body: { language: string; code: string }) =>
  api.post<SubmitResult>(`${base(s, r)}/submit`, body).then((x) => x.data);

// Common props for every round body component.
export interface RoundBodyProps {
  sessionId: string;
  state: RoundStateOut;
  onCompleted: () => void;
  /** Candidate's target level (sde1/sde2/sde3) — used to pick a fitting interviewer. */
  level?: string;
}

/** Same-tab route for a single round — its own URL so each round mounts fresh + isolated. */
export const roundRouteUrl = (sessionId: string, roundId: string) =>
  `/interview/${sessionId}/round/${roundId}`;
