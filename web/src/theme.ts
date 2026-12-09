/**
 * Which look the app uses. "standard" is the default; "comic" is the greyscale
 * ink-and-halftone look. The choice is kept in a cookie, like the locale, and
 * applied as <html data-theme="..."> so styles can key off it.
 */
import { useSyncExternalStore } from "react";

export const THEMES = [
  { id: "standard", name: "Standard", description: "Teal, follows light and dark mode" },
  { id: "comic", name: "Comic", description: "Greyscale ink and halftone dots" },
] as const;

export type Theme = (typeof THEMES)[number]["id"];

const COOKIE = "massikassi_theme";
const ONE_YEAR = 60 * 60 * 24 * 365;
const THEME_COLOR: Record<Theme, string> = { standard: "#0f766e", comic: "#141414" };

const isTheme = (value: string | undefined): value is Theme => THEMES.some((t) => t.id === value);

function readCookie(): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function apply(theme: Theme) {
  if (theme === "standard") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

const saved = readCookie();
let current: Theme = isTheme(saved) ? saved : "standard";
apply(current);
const listeners = new Set<() => void>();

export const getTheme = () => current;

export function setTheme(theme: Theme) {
  if (!isTheme(theme)) return;
  current = theme;
  apply(theme);
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(theme)}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
  listeners.forEach((listener) => listener());
}

/** Re-renders the calling component when the theme changes. */
export function useTheme(): Theme {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getTheme,
  );
}
