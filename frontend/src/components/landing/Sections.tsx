// Landing content sections (warm amber→rose theme, light + dark).
import type { ComponentType, SVGProps } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useAuthStore } from "../../store/authStore";
import Logo from "../shared/Logo";
import {
  ArrowRightIcon,
  ChartIcon,
  CodeIcon,
  EyeIcon,
  FileIcon,
  LayersIcon,
  MicIcon,
  NetworkIcon,
  StopwatchIcon,
  TargetIcon,
  UsersIcon,
} from "../shared/icons";
import Reveal from "./Reveal";

const GRADIENT = "bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 bg-clip-text text-transparent";

// Shared landing card surface (light + dark) with hover lift.
const CARD =
  "group relative h-full overflow-hidden rounded-2xl border border-black/10 bg-white/60 p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:border-amber-500/40 hover:shadow-xl hover:shadow-rose-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none dark:hover:shadow-rose-500/5";

function CornerGlow() {
  return (
    <div className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-gradient-to-br from-amber-500/20 to-rose-500/20 opacity-0 blur-2xl transition duration-300 group-hover:opacity-100" />
  );
}

function SectionTitle({ kicker, title }: { kicker: string; title: string }) {
  return (
    <Reveal className="mx-auto max-w-2xl text-center">
      <p className="text-sm font-medium uppercase tracking-widest text-amber-600 dark:text-amber-400">{kicker}</p>
      <h2 className="mt-3 text-3xl font-bold text-gray-900 dark:text-white sm:text-4xl">{title}</h2>
    </Reveal>
  );
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

function FeatureCard({ Icon, title, body }: { Icon: Icon; title: string; body: string }) {
  return (
    <div className={CARD}>
      <CornerGlow />
      <div className="relative flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="relative mt-4 text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
      <p className="relative mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">{body}</p>
    </div>
  );
}

export function WhyDifferent() {
  const items: { Icon: Icon; title: string; body: string }[] = [
    { Icon: MicIcon, title: "It talks, you talk", body: "A real voice conversation: push to talk, get spoken follow-ups. Not a text box pretending to be an interview." },
    { Icon: EyeIcon, title: "It watches your code live", body: "The agent reads your editor as you type and decides, on its own, whether to nudge, probe, or stay quiet." },
    { Icon: TargetIcon, title: "Your company, your level", body: "Every loop is tailored to a specific company and SDE level: the rounds, the bar, and the culture questions they actually ask." },
    { Icon: ChartIcon, title: "The whole loop + a verdict", body: "OA → coding → design → behavioral, then a round-wise scorecard, a hire/no-hire verdict, and an improvement plan." },
  ];
  return (
    <section className="px-6 py-20">
      <SectionTitle kicker="Why RoundZero" title="Built to feel like the real thing" />
      <div className="mx-auto mt-12 grid max-w-5xl gap-5 sm:grid-cols-2">
        {items.map((it, i) => (
          <Reveal key={it.title} delay={i * 80}>
            <FeatureCard {...it} />
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export function HowItWorks() {
  const steps: { label: string; Icon: Icon; title: string; body: string }[] = [
    { label: "Step 01", Icon: TargetIcon, title: "Pick your target", body: "Choose the company, the SDE level, and drop in your resume." },
    { label: "Step 02", Icon: MicIcon, title: "Run the live rounds", body: "Speak with the interviewer, code in the editor, sketch on the whiteboard. It adapts to you." },
    { label: "Step 03", Icon: ChartIcon, title: "Get your scorecard", body: "Round-wise scores, a verdict, and a focused plan for what to fix next." },
  ];
  return (
    <section id="how" className="scroll-mt-24 px-6 py-20">
      <SectionTitle kicker="How it works" title="Three steps to your Round Zero" />
      <div className="mx-auto mt-12 grid max-w-5xl gap-6 md:grid-cols-3">
        {steps.map((s, i) => (
          <Reveal key={s.label} delay={i * 100}>
            <div className={CARD}>
              <CornerGlow />
              <div className="relative flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
                  <s.Icon className="h-6 w-6" />
                </div>
                <span className="text-xs font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                  {s.label}
                </span>
              </div>
              <h3 className="relative mt-4 text-lg font-semibold text-gray-900 dark:text-white">{s.title}</h3>
              <p className="relative mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">{s.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export function RoundTypes() {
  const rounds: { tag: string; Icon: Icon; title: string; body: string }[] = [
    { tag: "OA", Icon: StopwatchIcon, title: "Online Assessment", body: "Timed editor, real test cases, instant verdict." },
    { tag: "DSA", Icon: CodeIcon, title: "Live Coding", body: "Voice + the agent watching your code in real time." },
    { tag: "Design", Icon: NetworkIcon, title: "System Design", body: "Whiteboard your architecture; it sees and probes it." },
    { tag: "LLD", Icon: LayersIcon, title: "Machine Coding", body: "Build something real; reviewed on structure & craft." },
    { tag: "Resume", Icon: FileIcon, title: "Tech + Resume", body: "Deep-dives on your projects and CS fundamentals." },
    { tag: "Behavioral", Icon: UsersIcon, title: "Behavioral & Values", body: "STAR answers scored against the company's culture." },
  ];
  return (
    <section id="rounds" className="scroll-mt-24 px-6 py-20">
      <SectionTitle kicker="Every round" title="The full interview loop" />
      <div className="mx-auto mt-12 grid max-w-5xl gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {rounds.map((r, i) => (
          <Reveal key={r.title} delay={i * 70}>
            <div className={CARD}>
              <CornerGlow />
              <div className="relative flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/25">
                  <r.Icon className="h-5 w-5" />
                </div>
                <span className="rounded-md bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-600 dark:text-amber-300">
                  {r.tag}
                </span>
              </div>
              <h3 className="relative mt-4 font-semibold text-gray-900 dark:text-white">{r.title}</h3>
              <p className="relative mt-1 text-sm leading-relaxed text-gray-600 dark:text-gray-400">{r.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export function AgencyMoment() {
  return (
    <section className="px-6 py-24">
      <Reveal className="relative mx-auto max-w-3xl text-center">
        {/* soft glow behind the quote */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-72 w-[40rem] max-w-full -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-rose-500/10 blur-3xl" />

        <span aria-hidden className="block font-serif text-7xl leading-none">
          <span className={GRADIENT}>“</span>
        </span>
        <p className="-mt-2 text-sm font-semibold uppercase tracking-[0.2em] text-amber-600 dark:text-amber-400">
          It has real judgment
        </p>
        <blockquote className="mt-5 text-3xl font-semibold leading-snug tracking-tight text-gray-900 dark:text-white sm:text-[2.6rem] sm:leading-[1.15]">
          At minute 8, you haven't written a line. A junior gets a nudge. A senior{" "}
          <span className={GRADIENT}>doesn't</span>. The interviewer decides, not a script.
        </blockquote>
      </Reveal>
    </section>
  );
}

export function FinalCTA() {
  const navigate = useNavigate();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return (
    <section className="px-6 py-20">
      <Reveal className="mx-auto max-w-4xl">
        {/* gradient hairline border via padding wrapper */}
        <div className="overflow-hidden rounded-[28px] bg-gradient-to-br from-amber-500 via-orange-500 to-rose-500 p-px shadow-2xl shadow-rose-500/20">
          <div className="relative overflow-hidden rounded-[27px] bg-amber-50 px-8 py-16 text-center dark:bg-gray-950">
            {/* inner glows */}
            <div className="pointer-events-none absolute -left-20 -top-20 h-64 w-64 rounded-full bg-amber-500/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -right-16 h-64 w-64 rounded-full bg-rose-500/20 blur-3xl" />

            <h2 className="relative text-4xl font-bold tracking-tight text-gray-900 dark:text-white sm:text-5xl">
              Run your{" "}
              <span className="bg-gradient-to-r from-amber-500 to-rose-500 bg-clip-text text-transparent">
                Round Zero
              </span>
              .
            </h2>
            <p className="relative mx-auto mt-4 max-w-md text-gray-600 dark:text-gray-300">
              Free to start. Practice the full loop until Round One feels easy.
            </p>
            <button
              onClick={() => navigate(isAuthenticated ? "/setup" : "/login?mode=signup")}
              className="group relative mt-8 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-8 py-3.5 font-semibold text-white shadow-lg shadow-rose-500/30 transition duration-200 hover:scale-[1.03] hover:brightness-110"
            >
              Start free
              <ArrowRightIcon className="h-5 w-5 transition-transform duration-200 group-hover:translate-x-0.5" />
            </button>
            <p className="relative mt-4 text-xs text-gray-500">
              No credit card — 2 free interview loops every week
            </p>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

function FootLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="text-gray-600 transition hover:text-amber-600 dark:text-gray-400 dark:hover:text-amber-400">
      {children}
    </a>
  );
}

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-black/10 bg-white dark:border-white/10 dark:bg-gray-900">
      <div className="mx-auto max-w-6xl px-6 py-14">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          {/* brand */}
          <div className="max-w-sm">
            <Logo size={30} />
            <p className="mt-4 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
              Voice-first AI mock interviews that run the full loop for the company and level
              you're actually targeting.
            </p>
            <p className="mt-4 bg-gradient-to-r from-amber-500 to-rose-500 bg-clip-text text-sm font-semibold text-transparent">
              Round Zero is where you prepare. Round One is where you win.
            </p>
          </div>

          {/* explore */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-widest text-gray-500">Explore</h4>
            <ul className="mt-4 space-y-3 text-sm">
              <li><FootLink href="#how">How it works</FootLink></li>
              <li><FootLink href="#rounds">The full loop</FootLink></li>
              <li><FootLink href="#companies">Companies</FootLink></li>
            </ul>
          </div>

          {/* account */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-widest text-gray-500">Get started</h4>
            <ul className="mt-4 space-y-3 text-sm">
              <li>
                <Link to="/login?mode=signup" className="text-gray-600 transition hover:text-amber-600 dark:text-gray-400 dark:hover:text-amber-400">
                  Create an account
                </Link>
              </li>
              <li>
                <Link to="/login" className="text-gray-600 transition hover:text-amber-600 dark:text-gray-400 dark:hover:text-amber-400">
                  Log in
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-black/10 pt-6 text-xs text-gray-500 dark:border-white/10 sm:flex-row">
          <span>© {year} RoundZero</span>
          <span>Built for engineers preparing for their next round.</span>
        </div>
      </div>
    </footer>
  );
}
