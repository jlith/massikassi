const money = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Formats an amount in currency units, e.g. 1234.5 -> "1,234.50" (locale dependent). */
export const formatMoney = (units: number) => money.format(units === 0 ? 0 : units);

/** Formats an amount in cents. */
export const formatCents = (cents: number) => formatMoney(cents / 100);

/** The browser locale's decimal separator, e.g. "," for Finnish and "." for English. */
export const decimalSeparator =
  new Intl.NumberFormat(undefined).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";

/** An amount as it should appear in an input: locale decimal separator, no grouping. */
export const formatAmountInput = (units: number) =>
  new Intl.NumberFormat(undefined, { useGrouping: false, minimumFractionDigits: units % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(units);

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
export const formatDate = (iso: string) => dateFormat.format(new Date(iso));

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
