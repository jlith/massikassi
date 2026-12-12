/**
 * Which look the app uses. "glass" is the default; "standard" is the plain teal
 * look with no data-theme attribute. The choice is kept in a cookie, like the
 * locale, and applied as <html data-theme="..."> so styles can key off it. A
 * cookie naming a theme that no longer exists (such as the removed "blueberry")
 * falls back to the default.
 *
 * Glass, being the default, is bundled with the main stylesheet (imported in
 * main.tsx after styles.css) so first-time visitors never see Standard flash first.
 *
 * Themes in LAZY have their own stylesheet (and pictures), which Vite splits into
 * a separate file: it is downloaded only when someone picks that theme, so an
 * unused theme costs nothing.
 */
import { useSyncExternalStore } from "react";

export const THEMES = [
  { id: "glass", name: "Glass", description: "Frosted glass on drifting pastel light" },
  { id: "standard", name: "Standard", description: "Teal, follows light and dark mode" },
  { id: "comic", name: "Comic", description: "Greyscale ink and halftone dots" },
  { id: "tome", name: "Wizard's tome", description: "Spellbook pages, potions and a watchful owl" },
  { id: "rogue", name: "Roguelike", description: "ASCII dungeon, monsters in the corners" },
] as const;

export type Theme = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: Theme = "glass";

const COOKIE = "massikassi_theme";
const ONE_YEAR = 60 * 60 * 24 * 365;
const THEME_COLOR: Record<Theme, string> = {
  standard: "#0f766e",
  comic: "#141414",
  tome: "#1d1240",
  rogue: "#000000",
  glass: "#ece6fb",
};

const LAZY: Partial<Record<Theme, () => Promise<unknown>>> = {
  tome: () => import("./themes/tome.css"),
  rogue: () => import("./themes/rogue.css"),
};

const isTheme = (value: string | undefined): value is Theme => THEMES.some((t) => t.id === value);

function readCookie(): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function show(theme: Theme) {
  if (theme === "standard") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

/** Switches once the theme's stylesheet is in, so the page never shows half a theme. */
function apply(theme: Theme) {
  const load = LAZY[theme];
  if (!load) return show(theme);
  load().then(
    () => current === theme && show(theme),
    () => current === theme && show(DEFAULT_THEME), // offline or a failed download: fall back
  );
}

const saved = readCookie();
let current: Theme = isTheme(saved) ? saved : DEFAULT_THEME;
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
