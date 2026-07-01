// Per-round-type briefing content shown before a round starts.
export interface Briefing {
  format: string;
  evaluated: string[];
  tools: string[];
  tips: string[];
  voice: boolean; // shows the mic / voice-engine readiness check
}

export const ROUND_BRIEFING: Record<string, Briefing> = {
  oa: {
    format:
      "A timed online assessment. Move between questions from the left rail — coding problems (solved against hidden test cases) and, for some companies, multiple-choice questions on CS fundamentals and aptitude. No interviewer; everything is auto-graded when you finish.",
    evaluated: ["Correctness vs hidden tests", "Edge-case handling", "CS-fundamentals MCQs", "Time complexity"],
    tools: ["Code editor", "Multiple choice"],
    tips: [
      "Read the constraints before coding.",
      "Run the examples, then test your own edge cases.",
      "Answer the MCQs too — they count toward your score.",
      "Use the left rail to jump between questions; Finish grades the whole set.",
    ],
    voice: false,
  },
  dsa: {
    format:
      "A live coding interview. A voice interviewer watches your editor as you work and probes your approach in real time.",
    evaluated: ["Approach & problem-solving", "Code quality", "Communication", "Time & space complexity"],
    tools: ["Code editor", "Microphone"],
    tips: ["Think out loud; explain before you code.", "State your complexity and edge cases."],
    voice: true,
  },
  system_design: {
    format:
      "A whiteboard design discussion over voice. Sketch your architecture; it's captured and probed for trade-offs.",
    evaluated: ["Breadth & depth", "Scalability & bottlenecks", "Trade-offs", "Failure modes"],
    tools: ["Whiteboard", "Microphone"],
    tips: ["Clarify requirements & scale first.", "Call out trade-offs explicitly."],
    voice: true,
  },
  machine_coding: {
    format:
      "A long-form build against a generated spec, with no interviewer and no hidden test cases. You design and build a working, well-structured mini-app, then submit it for review.",
    evaluated: ["Working solution", "Code structure, OOP & abstractions", "Extensibility", "Edge cases"],
    tools: ["Code editor", "Compile check"],
    tips: [
      "Get a working version first, then refactor toward clean abstractions.",
      "Organize your solution into multiple focused classes/modules (in the one file) — clear decomposition is rewarded over a single monolithic blob.",
      "An AI reviewer grades your code on correctness, structure, abstractions, extensibility, and edge cases.",
      "It's judged on design, not tests, so clean and readable beats cramming in features.",
      "You submit once. Use the compile check, then review before you submit.",
    ],
    voice: false,
  },
  technical_resume: {
    format:
      "A voice conversation about your resume projects, mixed with CS fundamentals (OS, DBMS, networks, OOP).",
    evaluated: ["Project depth", "Technical decisions & trade-offs", "CS fundamentals", "Communication"],
    tools: ["Microphone"],
    tips: ["Know your projects' decisions cold.", "Be ready to go deep on any line of your resume."],
    voice: true,
  },
  behavioral: {
    format:
      "A voice conversation. Behavioural and values questions, answered STAR-style (Situation, Task, Action, Result).",
    evaluated: ["STAR structure", "Ownership & impact", "Values alignment", "Communication"],
    tools: ["Microphone"],
    tips: ["Use STAR; lead with the situation.", "Have 3–4 concrete stories ready."],
    voice: true,
  },
  hiring_manager: {
    format:
      "A voice conversation with the hiring manager about fit, motivation, and the impact of your past work.",
    evaluated: ["Role & team fit", "Motivation", "Past impact", "Communication"],
    tools: ["Microphone"],
    tips: ["Connect your experience to the role.", "Show genuine interest in the team."],
    voice: true,
  },
  hr: {
    format: "A voice conversation covering role logistics, compensation expectations, and culture fit.",
    evaluated: ["Culture fit", "Expectations alignment", "Communication"],
    tools: ["Microphone"],
    tips: ["Know your expectations & timeline.", "Be honest and concise."],
    voice: true,
  },
};
