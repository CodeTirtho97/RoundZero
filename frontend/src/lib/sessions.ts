// Company + session API helpers.
import { api } from "./api";
import type { CompanyDetail, CompanyListItem, DashboardStats, ParsedResume, Scorecard, SessionListItem, SessionOut, Usage } from "./types";

export const getCompanies = () =>
  api.get<CompanyListItem[]>("/companies").then((x) => x.data);

export const getCompany = (id: string) =>
  api.get<CompanyDetail>(`/companies/${id}`).then((x) => x.data);

export const createSession = (body: { company_id: string; level: string; resume_id?: string }) =>
  api.post<SessionOut>("/sessions", body).then((x) => x.data);

export const getSession = (id: string) =>
  api.get<SessionOut>(`/sessions/${id}`).then((x) => x.data);

// Scores rounds lazily on the server, so this can take a few seconds the first time.
export const getScorecard = (id: string) =>
  api.get<Scorecard>(`/sessions/${id}/scorecard`).then((x) => x.data);

export const getSessionResume = (id: string) =>
  api.get<ParsedResume>(`/sessions/${id}/resume`).then((x) => x.data);

export const listSessions = () =>
  api.get<SessionListItem[]>("/sessions").then((x) => x.data);

export const deleteSession = (id: string) => api.delete(`/sessions/${id}`).then(() => {});

export const getUsage = () => api.get<Usage>("/auth/usage").then((x) => x.data);

export const getDashboardStats = () =>
  api.get<DashboardStats>("/sessions/stats").then((x) => x.data);

export interface ProfileUpdate {
  first_name?: string;
  last_name?: string;
  default_level?: string | null;
  preferred_language?: string | null;
  target_companies?: string[] | null;
  default_resume_id?: string | null;
}

export const updateProfile = (body: ProfileUpdate) =>
  api.patch("/auth/me", body).then((x) => x.data);

export const uploadResume = (file: File) => {
  const form = new FormData();
  form.append("file", file);
  return api
    .post<{ resume_id: string }>("/setup/resume", form)
    .then((x) => x.data);
};
