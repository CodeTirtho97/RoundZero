// Split-screen sign-in / sign-up: gradient brand panel + form (themed light/dark).
import { useState, type ComponentType, type InputHTMLAttributes, type SVGProps } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { api, apiErrorMessage } from "../lib/api";
import { logoUrl } from "../lib/constants";
import Logo, { LogoMark } from "../components/shared/Logo";
import ThemeToggle from "../components/shared/ThemeToggle";
import {
  ArrowRightIcon,
  ChartIcon,
  CheckIcon,
  EyeIcon as Eye,
  EyeOffIcon as EyeOff,
  LockIcon,
  MailIcon,
  MicIcon,
  TargetIcon,
  UserIcon,
} from "../components/shared/icons";
import { useAuthStore } from "../store/authStore";

const VALUE_POINTS = [
  { Icon: MicIcon, text: "A real voice interviewer that talks back" },
  { Icon: TargetIcon, text: "Tailored to your target company & level" },
  { Icon: ChartIcon, text: "Round-wise scorecard, verdict & plan" },
];

const TOP_COMPANIES = [
  { name: "Google", domain: "google.com" },
  { name: "Amazon", domain: "amazon.com" },
  { name: "Meta", domain: "meta.com" },
  { name: "Microsoft", domain: "microsoft.com" },
  { name: "Apple", domain: "apple.com" },
  { name: "Netflix", domain: "netflix.com" },
];

const PW_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: "At least 8 characters", test: (p) => p.length >= 8 },
  { label: "An uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { label: "A lowercase letter", test: (p) => /[a-z]/.test(p) },
  { label: "A number", test: (p) => /\d/.test(p) },
  { label: "A special character", test: (p) => /[^A-Za-z0-9]/.test(p) },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELD_CLS =
  "w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-3 text-sm text-gray-900 shadow-sm outline-none transition placeholder:text-gray-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 dark:border-white/10 dark:bg-white/5 dark:text-white dark:shadow-none";

// Same as FIELD_CLS but with right padding for the show/hide eye button.
const PW_FIELD_CLS =
  "w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 shadow-sm outline-none transition placeholder:text-gray-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 dark:border-white/10 dark:bg-white/5 dark:text-white dark:shadow-none";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
};

function Field({ icon: Icon, className, ...props }: FieldProps) {
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input {...props} className={className ?? FIELD_CLS} />
    </div>
  );
}

function Rule({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className={`flex items-center gap-2 text-xs transition ${ok ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400 dark:text-gray-500"}`}>
      <span className={`flex h-4 w-4 items-center justify-center rounded-full ${ok ? "bg-emerald-500/15" : "bg-black/5 dark:bg-white/10"}`}>
        {ok ? <CheckIcon className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full bg-current opacity-50" />}
      </span>
      {label}
    </li>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const setAuth = useAuthStore((s) => s.setAuth);

  const [mode, setMode] = useState<"login" | "register">(
    params.get("mode") === "signup" ? "register" : "login"
  );
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pwFocused, setPwFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isRegister = mode === "register";
  const emailValid = EMAIL_RE.test(email);
  const pwValid = PW_RULES.every((r) => r.test(password));
  const confirmValid = confirm.length > 0 && confirm === password;

  const formValid = isRegister
    ? firstName.trim() !== "" && lastName.trim() !== "" && emailValid && pwValid && confirmValid
    : emailValid && password.length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formValid) return;
    setError(null);
    setBusy(true);
    try {
      if (isRegister) {
        const { data } = await api.post("/auth/register", {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          email,
          password,
        });
        setAuth(data.access_token, email);
      } else {
        const { data } = await api.post("/auth/login", { email, password });
        setAuth(data.access_token, email);
      }
      navigate("/dashboard");
    } catch (err) {
      setError(apiErrorMessage(err, "Authentication failed"));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (m: "login" | "register") => {
    setMode(m);
    setError(null);
  };

  return (
    <div className="flex min-h-screen">
      {/* ── brand panel ── */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-gradient-to-br from-amber-700 via-orange-800 to-rose-900 p-12 text-white lg:flex">
        <div className="pointer-events-none absolute -left-20 -top-20 h-72 w-72 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -right-10 h-72 w-72 rounded-full bg-rose-950/30 blur-3xl" />

        <button onClick={() => navigate("/")} className="relative flex items-center gap-2 text-white">
          <LogoMark size={30} mono />
          <span className="text-lg font-bold tracking-tight">RoundZero</span>
        </button>

        <div className="relative">
          <h2 className="text-4xl font-bold leading-tight">
            Practice the loop.
            <br />
            Win the round.
          </h2>
          <ul className="mt-8 space-y-4">
            {VALUE_POINTS.map((v) => (
              <li key={v.text} className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 backdrop-blur">
                  <v.Icon className="h-5 w-5" />
                </span>
                <span className="text-white/90">{v.text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative">
          <p className="text-xs font-semibold uppercase tracking-widest text-white/70">
            Practice for interviews at
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {TOP_COMPANIES.map((c) => (
              <div
                key={c.domain}
                title={c.name}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white p-1.5 shadow-sm"
              >
                <img
                  src={logoUrl(`https://img.logo.dev/${c.domain}`, 64)}
                  alt={c.name}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            ))}
            <span className="ml-1 text-sm font-medium text-white/80">& many more</span>
          </div>
          <p className="mt-6 border-l-2 border-white/40 pl-4 text-base font-medium leading-relaxed tracking-tight text-white/75">
            Round Zero is where you <span className="font-bold text-white">prepare</span>.
            <br />
            Round One is where you <span className="font-bold text-white">win</span>.
          </p>
        </div>
      </div>

      {/* ── form panel ── */}
      <div className="relative flex w-full flex-col items-center justify-center px-6 py-10 lg:w-1/2">
        <div className="absolute right-6 top-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-sm">
          <button onClick={() => navigate("/")} className="lg:hidden">
            <Logo size={30} />
          </button>

          {/* segmented tabs */}
          <div className="mt-8 grid grid-cols-2 gap-1 rounded-xl border border-black/10 bg-black/[0.03] p-1 dark:border-white/10 dark:bg-white/5">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                onClick={() => switchMode(m)}
                className={`rounded-lg py-2 text-sm font-medium transition ${
                  mode === m
                    ? "bg-gradient-to-r from-amber-500 to-rose-500 text-white shadow-sm"
                    : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {m === "login" ? "Sign in" : "Sign up"}
              </button>
            ))}
          </div>

          <h1 className="mt-8 text-2xl font-bold text-gray-900 dark:text-white">
            {isRegister ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {isRegister ? "Start practicing in under a minute." : "Sign in to continue your prep."}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {isRegister && (
              <div className="grid grid-cols-2 gap-3">
                <Field icon={UserIcon} type="text" autoComplete="given-name" placeholder="First name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                <Field icon={UserIcon} type="text" autoComplete="family-name" placeholder="Last name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
              </div>
            )}

            <div>
              <Field icon={MailIcon} type="email" autoComplete="email" placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              {email.length > 0 && !emailValid && (
                <p className="mt-1 pl-1 text-xs text-rose-500 dark:text-rose-400">Enter a valid email address.</p>
              )}
            </div>

            {/* password */}
            <div className="relative">
              <LockIcon className="pointer-events-none absolute left-3 top-[1.15rem] h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type={showPw ? "text" : "password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
                placeholder={isRegister ? "Create a password" : "Password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={() => setPwFocused(true)}
                onBlur={() => setPwFocused(false)}
                className={PW_FIELD_CLS}
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute right-3 top-[1.15rem] -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {/* live password rules — shown once the password field is engaged */}
            {isRegister && (pwFocused || password.length > 0) && (
              <ul className="grid grid-cols-1 gap-1.5 rounded-lg border border-black/5 bg-black/[0.02] p-3 dark:border-white/5 dark:bg-white/[0.03] sm:grid-cols-2">
                {PW_RULES.map((r) => (
                  <Rule key={r.label} ok={r.test(password)} label={r.label} />
                ))}
              </ul>
            )}

            {/* confirm password (sign-up only) */}
            {isRegister && (
              <div>
                <div className="relative">
                  <LockIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Re-type password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    className={PW_FIELD_CLS}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((s) => !s)}
                    aria-label={showConfirm ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {confirm.length > 0 && confirm !== password && (
                  <p className="mt-1 pl-1 text-xs text-rose-500 dark:text-rose-400">Passwords don't match.</p>
                )}
              </div>
            )}

            {error && <p className="text-sm text-rose-500 dark:text-rose-400">{error}</p>}

            <button
              type="submit"
              disabled={busy || !formValid}
              className="group flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? (
                <>
                  <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  {isRegister ? "Creating account…" : "Signing in…"}
                </>
              ) : (
                <>
                  {isRegister ? "Create account" : "Sign in"}
                  <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>

          <button
            onClick={() => navigate("/")}
            className="mt-6 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
          >
            ← Back to home
          </button>
        </div>
      </div>
    </div>
  );
}
