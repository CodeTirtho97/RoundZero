// Auth state (token + user), backed by localStorage so it survives refresh.
import { create } from "zustand";

import { api } from "../lib/api";
import { clearToken, getToken, setToken } from "../lib/constants";

const EMAIL_KEY = "rz_email";

export interface MeUser {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  default_level?: string | null;
  preferred_language?: string | null;
  target_companies?: string[] | null;
  default_resume_id?: string | null;
  default_resume_name?: string | null;
}

interface AuthState {
  token: string | null;
  email: string | null;
  user: MeUser | null;
  isAuthenticated: boolean;
  setAuth: (token: string, email?: string | null) => void;
  setUser: (user: MeUser) => void;
  loadUser: (force?: boolean) => Promise<void>;
  logout: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  token: getToken(),
  email: localStorage.getItem(EMAIL_KEY),
  user: null,
  isAuthenticated: !!getToken(),
  setAuth: (token, email = null) => {
    setToken(token);
    if (email) localStorage.setItem(EMAIL_KEY, email);
    set({ token, email, isAuthenticated: true });
  },
  setUser: (user) => set({ user }),
  loadUser: async (force = false) => {
    if (!get().token) return;
    if (get().user && !force) return;
    try {
      const { data } = await api.get<MeUser>("/auth/me");
      set({ user: data });
    } catch {
      /* leave user null; header falls back to email */
    }
  },
  logout: () => {
    clearToken();
    localStorage.removeItem(EMAIL_KEY);
    set({ token: null, email: null, user: null, isAuthenticated: false });
  },
}));
