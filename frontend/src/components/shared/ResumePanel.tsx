// Renders a parsed resume for the Technical + Resume round so the candidate can glance at the
// same points the interviewer is probing. Read-only; lives inside a FloatingWindow.
import type { ParsedResume } from "../../lib/types";
import { InfoIcon } from "./icons";

function Chips({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <span
          key={s}
          className="rounded-md bg-black/5 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-white/10 dark:text-gray-300"
        >
          {s}
        </span>
      ))}
    </div>
  );
}

function Heading({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="h-3.5 w-1 rounded-full bg-gradient-to-b from-amber-500 to-rose-500" />
      <span className="text-[11px] font-bold uppercase tracking-widest text-gray-500">{label}</span>
    </div>
  );
}

export default function ResumePanel({ resume }: { resume: ParsedResume }) {
  const skills = resume.skills?.length ? resume.skills : resume.stack;
  return (
    <div className="space-y-5 p-4 text-sm text-gray-700 dark:text-gray-300">
      {/* clarify what this is, and that the interviewer sees the same parsed view */}
      <div className="flex items-start gap-2 rounded-lg border border-sky-500/30 bg-sky-500/[0.06] p-2.5 text-xs leading-relaxed text-gray-600 dark:text-gray-300">
        <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
        <span>
          This is the <strong className="font-semibold text-gray-800 dark:text-gray-100">parsed</strong> version of your
          résumé — the interviewer is working from this exact same view, so it's what their questions are anchored to.
        </span>
      </div>

      {/* header */}
      <div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">{resume.name || "Your resume"}</h2>
        {resume.email && <p className="text-xs text-gray-500">{resume.email}</p>}
      </div>

      {skills?.length > 0 && (
        <section className="space-y-2">
          <Heading label="Skills" />
          <Chips items={skills} />
        </section>
      )}

      {resume.experience?.length > 0 && (
        <section className="space-y-2.5">
          <Heading label="Experience" />
          {resume.experience.map((e, i) => (
            <div key={i}>
              <div className="font-semibold text-gray-900 dark:text-white">
                {e.role}
                {e.company && <span className="font-normal text-gray-500"> — {e.company}</span>}
              </div>
              {e.duration && <div className="text-xs text-gray-400">{e.duration}</div>}
              {e.highlights?.length > 0 && (
                <ul className="mt-1 space-y-1 text-xs leading-relaxed">
                  {e.highlights.map((h, j) => (
                    <li key={j} className="flex gap-1.5">
                      <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-500" /> {h}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      )}

      {resume.projects?.length > 0 && (
        <section className="space-y-2.5">
          <Heading label="Projects" />
          {resume.projects.map((p, i) => (
            <div key={i}>
              <div className="font-semibold text-gray-900 dark:text-white">{p.name}</div>
              {p.description && <p className="mt-0.5 text-xs leading-relaxed text-gray-500">{p.description}</p>}
              {p.tech_stack?.length > 0 && (
                <div className="mt-1.5">
                  <Chips items={p.tech_stack} />
                </div>
              )}
              {p.highlights?.length > 0 && (
                <ul className="mt-1.5 space-y-1 text-xs leading-relaxed">
                  {p.highlights.map((h, j) => (
                    <li key={j} className="flex gap-1.5">
                      <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-rose-500" /> {h}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      )}

      {resume.education?.length > 0 && (
        <section className="space-y-2">
          <Heading label="Education" />
          {resume.education.map((ed, i) => (
            <div key={i}>
              <div className="font-semibold text-gray-900 dark:text-white">{ed.institution}</div>
              <div className="text-xs text-gray-500">
                {[ed.degree, ed.year].filter(Boolean).join(" — ")}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
