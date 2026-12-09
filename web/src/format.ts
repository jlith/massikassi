import { getLocale } from "./locale";

// Formatters are cached per locale, because creating them is relatively slow.
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: (locale: string) => T): T {
  const locale = getLocale();
  const id = `${locale}|${key}`;
  if (!cache.has(id)) cache.set(id, make(locale));
  return cache.get(id) as T;
}

/** Formats an amount in currency units, e.g. 1234.5 -> "1,234.50" or "1 234,50". */
export const formatMoney = (units: number) =>
  cached("money", (l) => new Intl.NumberFormat(l, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).format(
    units === 0 ? 0 : units,
  );

/** Formats an amount in cents. */
export const formatCents = (cents: number) => formatMoney(cents / 100);

/** The locale's decimal separator, e.g. "," for Finnish and "." for English. */
export const decimalSeparator = () =>
  cached("plain", (l) => new Intl.NumberFormat(l))
    .formatToParts(1.5)
    .find((p) => p.type === "decimal")?.value ?? ".";

/** An amount as it should appear in an input: locale decimal separator, no grouping. */
export const formatAmountInput = (units: number) =>
  cached(units % 1 ? "input2" : "input0", (l) =>
    new Intl.NumberFormat(l, { useGrouping: false, minimumFractionDigits: units % 1 ? 2 : 0, maximumFractionDigits: 2 }),
  ).format(units);

export const formatDate = (iso: string) =>
  cached("date", (l) => new Intl.DateTimeFormat(l, { day: "numeric", month: "short", year: "numeric" })).format(
    new Date(iso),
  );

/** Date and time of a change log entry, e.g. "9 Dec, 14:31". */
export const formatLogTime = (iso: string) =>
  cached("logTime", (l) => new Intl.DateTimeFormat(l, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })).format(
    new Date(iso),
  );

/** ISO timestamp -> value for <input type="date"> in local time. */
export function toDateInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Value of <input type="date"> -> ISO timestamp. Keeps the time of `base` so
 * that payments on the same day stay in the order they were added.
 */
export function fromDateInput(value: string, base: string): string {
  if (value === toDateInput(base)) return base;
  const [y, m, d] = value.split("-").map(Number);
  const time = new Date(base);
  return new Date(y, m - 1, d, time.getHours(), time.getMinutes(), time.getSeconds()).toISOString();
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}

/** People in alphabetical order for the current locale (Ä and Ö after Z in Finnish). For display only. */
export function sortByName<T extends { name: string }>(people: ReadonlyArray<T>): T[] {
  const compare = compareNames();
  return [...people].sort((a, b) => compare(a.name, b.name));
}

/** Locale-aware name comparison, e.g. for sorting the settle-up lines. */
export function compareNames(): (a: string, b: string) => number {
  const locale = getLocale();
  if (collator?.locale !== locale) {
    collator = { locale, compare: new Intl.Collator(locale, { sensitivity: "base", numeric: true }).compare };
  }
  return collator.compare;
}
let collator: { locale: string; compare: (a: string, b: string) => number } | undefined;
