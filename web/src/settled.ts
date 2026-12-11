import type { Resolution } from "../../shared/src/costSharing";
import type { MassikassiEvent } from "../../shared/src/event";

/**
 * An event is settled when it has at least one real expense (not only
 * "Mark paid" payments) and nobody owes anything: every balance is zero.
 * Balances are already rounded to whole cents by the settlement. Derived on
 * every render and never stored, so it can't get out of sync.
 */
export function isSettled(event: MassikassiEvent, resolution: Resolution): boolean {
  return event.payments.some((p) => !p.settlement) && resolution.balance.every((b) => b.balance === 0);
}

/** When the last "Mark paid" payment was recorded, if any. */
export function lastSettlement(event: MassikassiEvent): string | undefined {
  let last: string | undefined;
  for (const p of event.payments) if (p.settlement && (!last || p.created > last)) last = p.created;
  return last;
}
