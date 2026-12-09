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
