// Landing page. Also kicks off the Kokoro TTS preload on mount so the ~250MB
// model downloads during the user's natural browsing, not at the first round.
import { useNavigate } from "react-router-dom";

import CompanyWall from "../components/landing/CompanyWall";
import Hero from "../components/landing/Hero";
import {
  AgencyMoment,
  FinalCTA,
  Footer,
  HowItWorks,
  RoundTypes,
  WhyDifferent,
} from "../components/landing/Sections";
import Logo from "../components/shared/Logo";
import ThemeToggle from "../components/shared/ThemeToggle";
import VoiceStatusPill from "../components/shared/VoiceStatusPill";
import { useKokoroLoader } from "../hooks/useKokoroLoader";

export default function Home() {
  const navigate = useNavigate();
  useKokoroLoader(true); // preload Kokoro on mount

  return (
    <div className="min-h-screen">
      {/* nav */}
      <nav className="fixed inset-x-0 top-0 z-40 border-b border-black/10 bg-white/80 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-gray-900/80 dark:shadow-none">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <Logo size={30} />
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <button
              onClick={() => navigate("/login?mode=signup")}
              className="rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-rose-500/20 transition hover:brightness-110"
            >
              Sign up
            </button>
            <button
              onClick={() => navigate("/login")}
              className="rounded-lg border border-black/15 px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-black/5 dark:border-white/15 dark:text-gray-200 dark:hover:bg-white/10"
            >
              Log in
            </button>
          </div>
        </div>
      </nav>

      <main>
        <Hero />
        <CompanyWall />
        <WhyDifferent />
        <HowItWorks />
        <RoundTypes />
        <AgencyMoment />
        <FinalCTA />
      </main>
      <Footer />

      <VoiceStatusPill />
    </div>
  );
}
