// Shared API types — mirror the backend Pydantic schemas.

export interface CompanyListItem {
  id: string;
  name: string;
  logo_url: string;
  focus_areas: string[];
  available_levels: string[];
}

export interface RoundConfig {
  order: number;
  type: string;
  label: string;
  duration_minutes: number;
  difficulty: string;
  focus: string[];
}

export interface CompanyAbout {
  founded: string;
  hq: string;
  employees: string;
  domain: string;
}

export interface CompanyDetail {
  id: string;
  name: string;
  logo_url: string;
  focus_areas: string[];
  interview_style: string;
  about?: CompanyAbout | null;
  levels: Record<
    string,
    { title: string; ctc_inr?: string | null; ctc_usd?: string | null; expectations?: string | null; rounds: RoundConfig[] }
  >;
}

// One-line general idea of each round type (shown in the loop overview).
export const ROUND_DESC: Record<string, string> = {
  oa: "Timed coding screen against hidden test cases, with no interviewer.",
  dsa: "Live coding with a voice interviewer watching your approach.",
  system_design: "Whiteboard a scalable system and defend your trade-offs.",
  machine_coding: "Build a working, well-structured mini-app under time.",
  technical_resume: "Deep-dive on your projects plus CS fundamentals.",
  behavioral: "Values and past-behaviour questions, answered STAR-style.",
  hiring_manager: "Fit, motivation, and past impact with the hiring manager.",
  hr: "Role logistics, compensation, and culture fit.",
};

export interface RoundOut {
  id: string;
  round_order: number;
  type: string;
  label: string;
  duration_minutes: number;
  difficulty: string;
  status: string; // pending | in_progress | completed | skipped
  score: number | null;
  max_score: number;
  started_at: string | null;
  completed_at: string | null;
}

export interface SessionOut {
  id: string;
  company_id: string;
  company_name: string;
  company_logo: string;
  level: string;
  status: string;
  total_score: number | null;
  rounds: RoundOut[];
  created_at: string;
  completed_at: string | null;
}

export interface SessionListItem {
  id: string;
  company_id: string;
  company_name: string;
  company_logo: string;
  level: string;
  status: string;
  total_score: number | null;
  total_rounds: number;
  completed_rounds: number;
  next_round_type: string | null;
  next_round_label: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ResumeProject {
  name: string;
  description: string;
  tech_stack: string[];
  highlights: string[];
}
export interface ResumeExperience {
  company: string;
  role: string;
  duration: string;
  highlights: string[];
}
export interface ResumeEducation {
  institution: string;
  degree: string;
  year: string;
}
export interface ParsedResume {
  name: string;
  email: string;
  projects: ResumeProject[];
  skills: string[];
  experience: ResumeExperience[];
  education: ResumeEducation[];
  stack: string[];
}

export interface Usage {
  loops_used: number;
  loops_limit: number;
  rounds_used: number;
  rounds_limit: number;
}

export interface RoundReadiness {
  type: string;
  avg: number; // 0-100
  count: number;
}

export interface DashboardStats {
  readiness: RoundReadiness[]; // sorted strongest-first
}

export interface TimerState {
  duration_seconds: number;
  remaining_seconds: number;
  deadline: number; // epoch seconds (server clock)
  expired: boolean;
}

export interface QuestionExample {
  input: string;
  output: string;
  explanation?: string;
}

export interface QuestionView {
  id: string;
  type: string;
  difficulty: string;
  title: string;
  description: string;
  constraints: string | null;
  examples: QuestionExample[] | null;
  starter_code: Record<string, string> | null;
  tags: string[];
}

export interface RoundStateOut extends RoundOut {
  session_id: string;
  timer: TimerState | null;
  question: QuestionView | null;
}

export interface RunResult {
  mode: string;
  runs: Array<Record<string, unknown>>;
}

export interface SubmitResult {
  status: string;
  score: number;
  max_score: number;
  total: number;
  passed: number;
  verdict: string;
  cases: Array<{ index: number; passed: boolean; status: string; time: number | null }>;
  compile_output: string | null;
}

// ── Scorecard ──────────────────────────────────────────────────────────────
export interface ScoreCriterion {
  name: string;
  score: number; // 0-10
  comment: string;
}

export interface RoundScoreView {
  id: string;
  type: string;
  label: string;
  status: string;
  scored: boolean;
  overall: number | null; // 0-100
  verdict: string | null;
  summary: string | null;
  criteria: ScoreCriterion[];
  strengths: string[];
  improvements: string[];
  note: string | null;
}

export interface Scorecard {
  session_id: string;
  company_name: string;
  level: string;
  status: string;
  overall: number | null; // 0-100
  verdict: string | null;
  completed_rounds: number;
  total_rounds: number;
  rounds: RoundScoreView[];
}

export const SUPPORTED_LANGUAGES = ["python", "javascript", "java", "cpp", "go"] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

const DEVICON = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons";

// Languages with official (devicon) logos for custom dropdowns.
export const LANGUAGE_OPTIONS: { value: Language; label: string; icon: string }[] = [
  { value: "python", label: "Python", icon: `${DEVICON}/python/python-original.svg` },
  { value: "javascript", label: "JavaScript", icon: `${DEVICON}/javascript/javascript-original.svg` },
  { value: "java", label: "Java", icon: `${DEVICON}/java/java-original.svg` },
  { value: "cpp", label: "C++", icon: `${DEVICON}/cplusplus/cplusplus-original.svg` },
  { value: "go", label: "Go", icon: `${DEVICON}/go/go-original.svg` },
];
