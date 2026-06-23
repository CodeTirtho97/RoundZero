// Company logo wall — uniform white chips (both themes) so dark/transparent
// brand logos stay legible; full-colour, name surfaces as a tooltip on hover.
import { useEffect, useState } from "react";

import { logoUrl } from "../../lib/constants";
import { getCompanies } from "../../lib/sessions";
import type { CompanyListItem } from "../../lib/types";
import Reveal from "./Reveal";

function CompanyTile({ company }: { company: CompanyListItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="group relative flex flex-col items-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-white p-2 shadow-sm ring-1 ring-black/5 transition duration-200 group-hover:-translate-y-1 group-hover:shadow-lg dark:shadow-black/40 dark:ring-white/10">
        {failed ? (
          <div className="flex h-full w-full items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-2xl font-bold text-white">
            {company.name.charAt(0)}
          </div>
        ) : (
          <img
            src={logoUrl(company.logo_url, 128)}
            alt={company.name}
            loading="lazy"
            className="max-h-full max-w-full object-contain"
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <span className="pointer-events-none absolute -bottom-8 z-10 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition group-hover:opacity-100 dark:bg-white dark:text-gray-900">
        {company.name}
      </span>
    </div>
  );
}

export default function CompanyWall() {
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);

  useEffect(() => {
    getCompanies().then(setCompanies).catch(() => setCompanies([]));
  }, []);

  if (companies.length === 0) return null;

  return (
    <section id="companies" className="scroll-mt-24 px-6 py-14">
      <Reveal className="mx-auto max-w-5xl text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-gray-500">
          Practice the actual loop for
        </p>
        <div className="mt-10 flex flex-col items-center gap-5">
          <div className="flex flex-wrap justify-center gap-5">
            {companies.slice(0, 7).map((c) => (
              <CompanyTile key={c.id} company={c} />
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-5">
            {companies.slice(7).map((c) => (
              <CompanyTile key={c.id} company={c} />
            ))}
          </div>
        </div>
      </Reveal>
    </section>
  );
}
