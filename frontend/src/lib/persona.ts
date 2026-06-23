// Interviewer personas for the voice rounds. The whole point of this file is that the
// displayed NAME and the spoken Kokoro VOICE always agree on gender — a female name must
// never be paired with a male voice (or vice versa). A persona is picked deterministically
// from a seed (the round id), so the same round always greets you with the same person, and
// different rounds in a session feel like different interviewers.
//
// Voice ids are kokoro-js v1.0 voices (a*/b* = American/British, f/m = female/male).

export interface Persona {
  name: string;
  gender: "female" | "male";
  voice: string; // kokoro-js voice id — gender matches `gender` above
}

// One mixed roster (interleaved F/M for variety). Only the higher-graded Kokoro voices are
// used — the best female voices reach grade A (af_heart/af_bella), the best male ones cap at
// C+ (am_fenrir/am_michael/am_puck) — and a voice may be reused across names; only the name's
// gender has to match its voice. The roster is big enough that a whole loop's rounds each get
// a DISTINCT person (see `pickPersona`).
const ROSTER: Persona[] = [
  { name: "Aanya Sharma", gender: "female", voice: "af_heart" }, //  A
  { name: "Rohan Mehta", gender: "male", voice: "am_michael" }, //  C+
  { name: "Maya Chen", gender: "female", voice: "af_bella" }, //  A-
  { name: "Daniel Brooks", gender: "male", voice: "am_fenrir" }, //  C+
  { name: "Sarah Williams", gender: "female", voice: "af_nicole" }, //  B-
  { name: "James Carter", gender: "male", voice: "am_puck" }, //  C+
  { name: "Priya Nair", gender: "female", voice: "af_heart" }, //  A
  { name: "Arjun Verma", gender: "male", voice: "am_michael" }, //  C+
  { name: "Emma Bennett", gender: "female", voice: "bf_emma" }, //  B-
  { name: "George Hayes", gender: "male", voice: "bm_george" }, //  C
  { name: "Lena Fischer", gender: "female", voice: "af_bella" }, //  A-
  { name: "Vikram Iyer", gender: "male", voice: "am_fenrir" }, //  C+
  { name: "Grace Park", gender: "female", voice: "af_nicole" }, //  B-
  { name: "Marcus Reed", gender: "male", voice: "am_puck" }, //  C+
  { name: "Nina Kapoor", gender: "female", voice: "af_heart" }, //  A
  { name: "Tom Walker", gender: "male", voice: "bm_fable" }, //  C
];

// Friendly title per round type, shown under the interviewer's name.
const ROLE_TITLE: Record<string, string> = {
  behavioral: "Behavioral Interviewer",
  technical_resume: "Technical Interviewer",
  hiring_manager: "Hiring Manager",
  hr: "HR Partner",
  dsa: "Coding Interviewer",
  system_design: "Design Interviewer",
};

export function roleTitle(roundType: string): string {
  return ROLE_TITLE[roundType] ?? "Interviewer";
}

// Who realistically takes each round, given the candidate's target level. Behavioural &
// hiring-manager rounds are run by a manager; resume/CS deep-dives by a senior IC; live
// coding/design by a senior peer; HR by a recruiter. Candidate levels are sde1/sde2/sde3.
const MANAGER_BY_LEVEL: Record<string, string> = {
  sde1: "Engineering Manager",
  sde2: "Engineering Manager",
  sde3: "Senior Engineering Manager",
};
const SENIOR_IC_BY_LEVEL: Record<string, string> = {
  sde1: "Senior Engineer · SDE-3",
  sde2: "Staff Engineer",
  sde3: "Principal Engineer",
};
const PEER_IC_BY_LEVEL: Record<string, string> = {
  sde1: "SDE-2",
  sde2: "SDE-3",
  sde3: "Staff Engineer",
};

export function interviewerDesignation(roundType: string, level: string | undefined): string {
  const lv = (level ?? "sde2").toLowerCase();
  switch (roundType) {
    case "behavioral":
    case "hiring_manager":
      return MANAGER_BY_LEVEL[lv] ?? "Engineering Manager";
    case "hr":
      return "HR Partner";
    case "technical_resume":
      return SENIOR_IC_BY_LEVEL[lv] ?? "Senior Engineer";
    case "dsa":
    case "system_design":
      return PEER_IC_BY_LEVEL[lv] ?? "Senior Engineer";
    default:
      return "Senior Engineer";
  }
}

// Small, stable string hash (djb2) — deterministic across reloads, unlike Math.random.
function hash(seed: string): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = (h * 33) ^ seed.charCodeAt(i);
  return h >>> 0;
}

/**
 * Pick the interviewer for one round, deterministically AND distinct across the loop.
 *
 * The session id seeds a stable starting offset into the roster, and the round's order walks
 * along from there — so every round in a session lands on a different roster entry (no repeated
 * name within a loop, as long as the loop has ≤ ROSTER.length rounds), while two different
 * sessions get different interviewers. Same inputs → same person on every reload (no storage).
 */
export function pickPersona(sessionId: string, roundOrder: number): Persona {
  const base = hash(sessionId || "default");
  const idx = (base + Math.max(0, Math.trunc(roundOrder))) % ROSTER.length;
  return ROSTER[idx];
}
