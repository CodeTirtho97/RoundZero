// Shared API types — mirror the backend Pydantic schemas.

export interface CompanyListItem {
  id: string;
  name: string;
  logo_url: string;
  focus_areas: string[];
  available_levels: string[];
}

export interface McqSection {
  count: number;
  categories: string[];
}

export interface QuestionPlan {
  count: number; // how many (coding) questions this round carries
  difficulties: string[]; // per-question difficulty, e.g. ["medium", "hard"]
  adaptive: boolean; // whether the interviewer stretches/adjusts difficulty mid-round
  mcqs?: McqSection | null; // OA MCQ section, when the company runs a mixed coding+MCQ OA
}

// Human label for what a round carries, e.g. "1 question", "2 questions",
// or "2 coding + 10 MCQs" for a mixed OA.
export function questionCountLabel(plan: QuestionPlan | null | undefined): string | null {
  if (!plan || !plan.count) return null;
  if (plan.mcqs && plan.mcqs.count > 0) {
    return `${plan.count} coding + ${plan.mcqs.count} MCQs`;
  }
  return `${plan.count} question${plan.count === 1 ? "" : "s"}`;
}

export interface RoundConfig {
  order: number;
  type: string;
  label: string;
  duration_minutes: number;
  difficulty: string;
  focus: string[];
  question_plan: QuestionPlan;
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
  question_plan: QuestionPlan | null;
  what_to_expect: string | null; // company-specific briefing blurb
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

export interface CriterionTrend {
  name: string;
  avg: number; // 0-100
  count: number;
  delta: number; // recent-vs-earlier change (signed, 0-100); 0 if too few samples
}

export interface DashboardStats {
  readiness: RoundReadiness[]; // sorted strongest-first
  criteria: CriterionTrend[]; // per-criterion averages, strongest-first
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

export interface McqView {
  id: string;
  difficulty: string;
  question: string; // the stem
  options: string[];
  category: string | null;
}

export interface OaItemView {
  index: number;
  kind: "coding" | "mcq";
  coding: QuestionView | null;
  mcq: McqView | null;
}

export interface RoundStateOut extends RoundOut {
  session_id: string;
  timer: TimerState | null;
  question: QuestionView | null;
  oa_items: OaItemView[] | null; // OA only: the ordered coding+MCQ set
}

export interface OaFinishResult {
  status: string;
  score: number;
  max_score: number;
  overall: number;
  verdict: string;
  coding_passed: number;
  coding_total: number;
  mcq_correct: number;
  mcq_total: number;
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

export interface TranscriptTurn {
  speaker: string; // "candidate" | "interviewer"
  content: string;
}

export interface CodeReceipt {
  language: string;
  code: string;
  passed: number | null;
  total: number | null;
  verdict: string | null;
}

export interface OaCodingItem {
  title: string;
  difficulty: string | null;
  language: string | null;
  code: string;
  passed: number | null;
  total: number | null;
  verdict: string | null;
}

export interface OaMcqItem {
  question: string;
  options: string[];
  selected_index: number | null;
  correct_index: number | null;
  correct: boolean;
  explanation: string | null;
  category: string | null;
}

export interface OaBreakdown {
  coding: OaCodingItem[];
  mcq: OaMcqItem[];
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
  ideal_answer: string | null; // "what a strong answer looked like"
  transcript: TranscriptTurn[]; // receipts — the round's conversation
  code: CodeReceipt | null; // receipts — the round's code submission
  oa: OaBreakdown | null; // receipts — per-item results for a multi-question OA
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
  synthesis: string | null; // cross-round narrative debrief
  focus_areas: string[]; // prioritised things to work on next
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
