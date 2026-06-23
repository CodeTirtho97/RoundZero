// Profile / Account — name, interview defaults, and a reusable default resume.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import AppShell from "../components/shared/AppShell";
import Dropdown from "../components/shared/Dropdown";
import { ArrowRightIcon, CheckIcon } from "../components/shared/icons";
import { apiErrorMessage } from "../lib/api";
import { logoUrl } from "../lib/constants";
import { getCompanies, updateProfile, uploadResume } from "../lib/sessions";
import { LANGUAGE_OPTIONS, type CompanyListItem } from "../lib/types";
import { useAuthStore } from "../store/authStore";

const LEVELS: [string, string][] = [
  ["sde1", "SDE-1"],
  ["sde2", "SDE-2"],
  ["sde3", "SDE-3"],
];

const INPUT =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 shadow-sm outline-none transition placeholder:text-gray-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 dark:border-white/10 dark:bg-white/5 dark:text-white dark:shadow-none";

function Section({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`flex flex-col rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none ${className}`}
    >
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
      {subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}
      <div className="mt-5 flex-1">{children}</div>
    </section>
  );
}

export default function Profile() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const loadUser = useAuthStore((s) => s.loadUser);
  const setUser = useAuthStore((s) => s.setUser);

  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [level, setLevel] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [resumeName, setResumeName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadUser(true);
    getCompanies().then(setCompanies).catch(() => {});
  }, [loadUser]);

  useEffect(() => {
    if (!user) return;
    setFirstName(user.first_name ?? "");
    setLastName(user.last_name ?? "");
    setLevel(user.default_level ?? null);
    setLanguage(user.preferred_language ?? null);
    setTargets(user.target_companies ?? []);
    setResumeName(user.default_resume_name ?? null);
  }, [user]);

  const toggleTarget = (id: string) =>
    setTargets((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");
  const avatarText = (
    (firstName.trim()[0] ?? "") + (lastName.trim()[0] ?? "") || user?.email?.[0] || "?"
  ).toUpperCase();

  const summary: [string, string][] = [
    ["Level", LEVELS.find(([k]) => k === level)?.[1] ?? "Not set"],
    ["Language", LANGUAGE_OPTIONS.find((o) => o.value === language)?.label ?? "No preference"],
    ["Targets", targets.length ? `${targets.length} selected` : "None"],
    ["Resume", resumeName ? "Added" : "Not added"],
  ];

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateProfile({
        first_name: firstName.trim() || undefined,
        last_name: lastName.trim() || undefined,
        default_level: level,
        preferred_language: language,
        target_companies: targets,
      });
      setUser(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const onResume = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { resume_id } = await uploadResume(file);
      const updated = await updateProfile({ default_resume_id: resume_id });
      setUser(updated);
      setResumeName(updated.default_resume_name ?? file.name);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setUploading(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-6">
          <button
            onClick={() => navigate("/dashboard")}
            className="group inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 underline-offset-4 transition hover:text-amber-600 hover:underline dark:text-gray-400 dark:hover:text-amber-400"
          >
            <ArrowRightIcon className="h-4 w-4 rotate-180 transition-transform group-hover:-translate-x-0.5" />
            Return to Dashboard
          </button>
        </div>
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Profile</h1>
        <p className="mt-1 text-gray-600 dark:text-gray-400">
          Set defaults so starting a new interview is one click.
        </p>

        <div className="mt-8 grid gap-6 lg:grid-cols-[300px_1fr]">
          {/* Identity + resume — narrow-friendly, sticky on desktop */}
          <aside className="space-y-6">
            <div className="flex flex-col items-center rounded-2xl border border-black/10 bg-white p-6 text-center shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-rose-500 text-2xl font-bold text-white shadow-lg shadow-rose-500/25">
                {avatarText}
              </div>
              <h2 className="mt-4 w-full truncate text-lg font-semibold text-gray-900 dark:text-white">
                {fullName || "Your profile"}
              </h2>
              <p className="mt-0.5 w-full truncate text-sm text-gray-500">{user?.email}</p>
            </div>

            <Section title="Default resume" subtitle="Reused for every interview.">
              {resumeName ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-black/10 bg-black/[0.02] px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <span className="truncate text-sm text-gray-700 dark:text-gray-300">📄 {resumeName}</span>
                  <label className="shrink-0 cursor-pointer text-sm font-medium text-amber-600 hover:underline dark:text-amber-400">
                    {uploading ? "Uploading…" : "Replace"}
                    <input type="file" accept="application/pdf" className="hidden" onChange={(e) => onResume(e.target.files?.[0])} />
                  </label>
                </div>
              ) : (
                <label className="flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-black/20 px-4 py-6 text-center text-sm text-gray-500 transition hover:border-amber-500/50 dark:border-white/15">
                  {uploading ? "Uploading & parsing…" : "Click to upload a PDF resume"}
                  <input type="file" accept="application/pdf" className="hidden" onChange={(e) => onResume(e.target.files?.[0])} />
                </label>
              )}
            </Section>

            <Section title="At a glance" subtitle="Your current defaults." className="flex-1">
              <dl className="flex h-full flex-col justify-center space-y-3 text-sm">
                {summary.map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-3">
                    <dt className="text-gray-500">{k}</dt>
                    <dd className="truncate font-medium text-gray-900 dark:text-white">{v}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          </aside>

          {/* Editable settings */}
          <div className="flex flex-col gap-6">
            <Section title="Account">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs uppercase tracking-wide text-gray-500">First name</label>
                  <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className={`mt-1 ${INPUT}`} />
                </div>
                <div>
                  <label className="text-xs uppercase tracking-wide text-gray-500">Last name</label>
                  <input value={lastName} onChange={(e) => setLastName(e.target.value)} className={`mt-1 ${INPUT}`} />
                </div>
              </div>
              <div className="mt-4">
                <label className="text-xs uppercase tracking-wide text-gray-500">Email</label>
                <input value={user?.email ?? ""} disabled className={`mt-1 ${INPUT} cursor-not-allowed opacity-60`} />
              </div>
            </Section>

            <Section title="Interview defaults" subtitle="Pre-fill the setup screen with these.">
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="text-xs uppercase tracking-wide text-gray-500">Default level</label>
                  <div className="mt-2 inline-flex rounded-xl border border-black/10 bg-black/[0.02] p-1 dark:border-white/10 dark:bg-white/5">
                    {LEVELS.map(([key, lbl]) => (
                      <button
                        key={key}
                        onClick={() => setLevel(level === key ? null : key)}
                        className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${
                          level === key
                            ? "bg-gradient-to-r from-amber-500 to-rose-500 text-white shadow"
                            : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wide text-gray-500">Preferred language</label>
                  <div className="mt-2">
                    <Dropdown
                      value={language}
                      onChange={setLanguage}
                      options={LANGUAGE_OPTIONS}
                      allowEmpty
                      emptyLabel="No preference"
                      placeholder="No preference"
                    />
                  </div>
                </div>
              </div>

              <label className="mt-5 block text-xs uppercase tracking-wide text-gray-500">Target companies</label>
              <div className="mt-2 flex flex-wrap gap-2">
                {companies.map((c) => {
                  const on = targets.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => toggleTarget(c.id)}
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition ${
                        on
                          ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-black/10 text-gray-600 hover:bg-black/5 dark:border-white/10 dark:text-gray-400 dark:hover:bg-white/10"
                      }`}
                    >
                      <img src={logoUrl(c.logo_url, 32)} alt="" className="h-4 w-4 rounded-sm" onError={(e) => (e.currentTarget.style.display = "none")} />
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </Section>

            {error && <p className="text-sm text-rose-500 dark:text-rose-400">{error}</p>}

            {/* save bar */}
            <div className="flex items-center justify-end gap-3">
              {saved && (
                <span className="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-400">
                  <CheckIcon className="h-4 w-4" /> Saved
                </span>
              )}
              <button
                onClick={save}
                disabled={saving}
                className="rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-6 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
