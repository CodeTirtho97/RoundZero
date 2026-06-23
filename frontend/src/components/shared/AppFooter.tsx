// Slim footer for post-login pages (one row; wraps on mobile). NOT used in the
// focused interview room.
import { Link } from "react-router-dom";

import { LogoMark } from "./Logo";

export default function AppFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-black/10 bg-white dark:border-white/10 dark:bg-gray-900">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-6 py-4 text-xs text-gray-500 sm:flex-row">
        <div className="flex items-center gap-2">
          <LogoMark size={18} />
          <span>© {year} RoundZero</span>
        </div>
        <div className="flex items-center gap-5">
          <Link to="/dashboard" className="hover:text-amber-600 dark:hover:text-amber-400">Dashboard</Link>
          <Link to="/setup" className="hover:text-amber-600 dark:hover:text-amber-400">New interview</Link>
        </div>
      </div>
    </footer>
  );
}
