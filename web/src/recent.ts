/**
 * Favorite events, kept only in this browser (localStorage, never sent to the
 * server), so people can find events again without the link and stay
 * anonymous. Events you create are added automatically; any event can be
 * starred or unstarred. `name` and `settled` are remembered, so the front page
 * shows them at once; it then asks the server for the current ones in one request.
 */
export interface FavoriteEvent {
  code: string;
  name: string;
  /** When this browser last opened the event (ISO). The list is sorted by it. */
  opened: string;
  settled?: boolean;
}

const KEY = "massikassi.favorites";
/** The old "recent events" list: its events become favorites once, so nobody loses their list. */
const OLD_KEY = "massikassi.recent";
/** A generous cap, only so the stored list can't grow without bound. */
const MAX = 100;

function read(key: string): unknown[] | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return undefined;
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return undefined;
  }
}

function save(list: FavoriteEvent[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // Private mode or full storage: the list is only a convenience.
  }
}

export function getFavorites(): FavoriteEvent[] {
  let list = read(KEY);
  if (list === undefined) {
    const old = read(OLD_KEY);
    if (old) {
      list = old.map((e) => {
        const { code, name, visited } = (e ?? {}) as { code?: unknown; name?: unknown; visited?: unknown };
        return { code, name, opened: visited };
      });
      save(list.filter(valid));
      try {
        localStorage.removeItem(OLD_KEY);
      } catch {
        // Nothing to do: the migration runs again next time.
      }
    }
  }
  return (list ?? []).filter(valid).sort((a, b) => (a.opened < b.opened ? 1 : a.opened > b.opened ? -1 : 0));
}

function valid(e: unknown): e is FavoriteEvent {
  const f = e as FavoriteEvent;
  return typeof f?.code === "string" && typeof f?.name === "string" && typeof f?.opened === "string";
}

export function isFavorite(code: string): boolean {
  return getFavorites().some((e) => e.code === code);
}

/** Stars an event (or puts it back, e.g. on Undo). */
export function addFavorite(event: FavoriteEvent) {
  save([event, ...getFavorites().filter((e) => e.code !== event.code)]);
}

export function removeFavorite(code: string) {
  save(getFavorites().filter((e) => e.code !== code));
}

/** After the front page asked the server: store the current names and settled status. Keeps `opened` as it was. */
export function applyStatuses(statuses: ReadonlyArray<{ code: string; name: string; settled: boolean }>) {
  const byCode = new Map(statuses.map((s) => [s.code, s]));
  const list = getFavorites().map((e) => {
    const s = byCode.get(e.code);
    return s ? { ...e, name: s.name, settled: s.settled } : e;
  });
  save(list);
}

/** On opening an event: refresh its name and settled status, if it is a favorite. */
export function refreshFavorite(code: string, name: string, settled: boolean) {
  const list = getFavorites();
  const i = list.findIndex((e) => e.code === code);
  if (i < 0) return;
  list[i] = { ...list[i], name, settled, opened: new Date().toISOString() };
  save(list);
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
    // Only favorite events are worth remembering.
    const known = new Set(getFavorites().map((e) => e.code));
    for (const key of Object.keys(next)) if (!known.has(key) && key !== code) delete next[key];
    localStorage.setItem(FOCUS_KEY, JSON.stringify(next));
  } catch {
    // Private mode or full storage: this is only a convenience.
  }
}
