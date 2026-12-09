/**
 * Which locale numbers and dates are formatted with.
 * Default: navigator.language. The user can pick any of navigator.languages,
 * and the choice is kept in a cookie.
 */
import { useSyncExternalStore } from "react";

const COOKIE = "massikassi_locale";
const ONE_YEAR = 60 * 60 * 24 * 365;

function supported(tag: string): string | undefined {
  try {
    return Intl.NumberFormat.supportedLocalesOf([tag])[0];
  } catch {
    return undefined; // not a valid language tag
  }
}

/** The locales the user can choose from: the browser's languages, without duplicates. */
export function availableLocales(): string[] {
  const list = navigator.languages?.length ? navigator.languages : [navigator.language];
  return [...new Set(list.map(supported).filter((t): t is string => !!t))];
}

function readCookie(): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function initialLocale(): string {
  const saved = readCookie();
  // Only honour a saved choice that is still one of the browser's languages.
  if (saved && availableLocales().includes(saved)) return saved;
  return supported(navigator.language) ?? "en";
}

let current = initialLocale();
const listeners = new Set<() => void>();

export const getLocale = () => current;

export function setLocale(locale: string) {
  if (!availableLocales().includes(locale)) return;
  current = locale;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
  listeners.forEach((listener) => listener());
}

/** Re-renders the calling component when the locale changes. */
export function useLocale(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getLocale,
  );
}
