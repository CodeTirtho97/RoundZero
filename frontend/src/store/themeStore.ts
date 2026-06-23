// Light/dark theme — class-based (toggles `dark` on <html>), persisted.
// The initial class is set pre-paint by the inline script in index.html.
import { create } from "zustand";

export type Theme = "light" | "dark";
const KEY = "rz_theme";

function read(): Theme {
  try {
    return (localStorage.getItem(KEY) as Theme) || "dark";
  } catch {
    return "dark";
  }
}

function apply(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* ignore */
  }
}

interface ThemeState {
  theme: Theme;
  toggle: () => void;
  setTheme: (t: Theme) => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: read(),
  toggle: () => {
    const next: Theme = get().theme === "dark" ? "light" : "dark";
    apply(next);
    set({ theme: next });
  },
  setTheme: (t) => {
    apply(t);
    set({ theme: t });
  },
}));
