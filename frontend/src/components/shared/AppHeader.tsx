// Shared header for post-login pages: logo, theme toggle, user menu.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useAuthStore } from "../../store/authStore";
import Logo from "./Logo";
import ThemeToggle from "./ThemeToggle";
import { ChevronDownIcon, LogoutIcon, PlusIcon, UserIcon } from "./icons";

function initials(user: { first_name?: string | null; last_name?: string | null; email?: string | null } | null) {
  if (user?.first_name || user?.last_name) {
    return `${user.first_name?.[0] ?? ""}${user.last_name?.[0] ?? ""}`.toUpperCase() || "U";
  }
  return (user?.email?.[0] ?? "U").toUpperCase();
}

export default function AppHeader() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const email = useAuthStore((s) => s.email);
  const loadUser = useAuthStore((s) => s.loadUser);
  const logout = useAuthStore((s) => s.logout);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadUser();
  }, [loadUser]);

  // close on outside click + Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ");
  const displayEmail = user?.email ?? email;

  return (
    <header className="sticky top-0 z-30 border-b border-black/10 bg-white/80 backdrop-blur-md dark:border-white/10 dark:bg-gray-900/80">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
        <button onClick={() => navigate("/dashboard")} aria-label="Dashboard">
          <Logo size={28} />
        </button>

        <div className="flex items-center gap-2">
          <ThemeToggle />

          <div className="relative" ref={ref}>
            <button
              onClick={() => setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={open}
              className="flex items-center gap-1.5 rounded-full border border-black/10 py-1 pl-1 pr-2 transition hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/10"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700 ring-1 ring-black/5 dark:bg-white/10 dark:text-gray-100 dark:ring-white/10">
                {initials(user ?? { email })}
              </span>
              <ChevronDownIcon className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
            </button>

            {/* dropdown (always mounted; animated) */}
            <div
              role="menu"
              className={`absolute right-0 mt-2 w-60 origin-top-right overflow-hidden rounded-xl border border-black/10 bg-white shadow-xl transition duration-150 ease-out dark:border-white/10 dark:bg-gray-900 ${
                open ? "scale-100 opacity-100" : "pointer-events-none -translate-y-1 scale-95 opacity-0"
              }`}
            >
              <div className="flex items-center gap-3 border-b border-black/5 px-4 py-3 dark:border-white/10">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-semibold text-gray-700 ring-1 ring-black/5 dark:bg-white/10 dark:text-gray-100 dark:ring-white/10">
                  {initials(user ?? { email })}
                </span>
                <div className="min-w-0">
                  {name && <div className="truncate text-sm font-medium text-gray-900 dark:text-white">{name}</div>}
                  <div className="truncate text-xs text-gray-500">{displayEmail}</div>
                </div>
              </div>

              <button
                onClick={() => {
                  setOpen(false);
                  navigate("/profile");
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-gray-700 transition hover:bg-black/5 dark:text-gray-200 dark:hover:bg-white/10"
              >
                <UserIcon className="h-4 w-4 text-gray-400" />
                Profile
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  navigate("/setup");
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-gray-700 transition hover:bg-black/5 dark:text-gray-200 dark:hover:bg-white/10"
              >
                <PlusIcon className="h-4 w-4 text-gray-400" />
                New interview
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  logout();
                  navigate("/login");
                }}
                className="flex w-full items-center gap-2.5 border-t border-black/5 px-4 py-2.5 text-left text-sm text-rose-600 transition hover:bg-rose-500/10 dark:border-white/10 dark:text-rose-400"
              >
                <LogoutIcon className="h-4 w-4" />
                Log out
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
