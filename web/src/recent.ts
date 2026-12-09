/** Events this browser has opened, so people can find them again without the link. */
export interface RecentEvent {
  code: string;
  name: string;
  visited: string;
}

const KEY = "massikassi.recent";
const MAX = 12;

export function getRecent(): RecentEvent[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((e) => typeof e?.code === "string" && typeof e?.name === "string") : [];
  } catch {
    return [];
  }
}

export function rememberEvent(code: string, name: string) {
  const list = getRecent().filter((e) => e.code !== code);
  list.unshift({ code, name, visited: new Date().toISOString() });
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // Private mode or full storage: the list is only a convenience.
  }
}

export function forgetEvent(code: string) {
  localStorage.setItem(KEY, JSON.stringify(getRecent().filter((e) => e.code !== code)));
}

const FOCUS_KEY = "massikassi.focus";

/** The person whose view of an event this browser last picked on Balances ("" = everyone). */
export function getFocusPerson(code: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(FOCUS_KEY) ?? "{}");
    return typeof map?.[code] === "string" ? map[code] : "";
  } catch {
    return "";
  }
}

export function setFocusPerson(code: string, personId: string) {
  try {
    const map = JSON.parse(localStorage.getItem(FOCUS_KEY) ?? "{}");
    const next = map && typeof map === "object" && !Array.isArray(map) ? map : {};
    if (personId) next[code] = personId;
    else delete next[code];
    // Only events still in the recent list are worth remembering.
    const known = new Set(getRecent().map((e) => e.code));
    for (const key of Object.keys(next)) if (!known.has(key) && key !== code) delete next[key];
    localStorage.setItem(FOCUS_KEY, JSON.stringify(next));
  } catch {
    // Private mode or full storage: this is only a convenience.
  }
}
