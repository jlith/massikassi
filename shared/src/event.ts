/**
 * The event model shared by the API and the web app.
 * One event is stored as one Cosmos DB document.
 */
import { dividePayment, resolve, type DueInput, type Resolution, type ResolvablePayment } from "./costSharing";

export interface Participant {
  id: string;
  name: string;
}

/** A divided due as stored with the payment, as the legacy app stored them in api_due. */
export interface StoredDue {
  participantId: string;
  payer: boolean;
  /** In currency units: positive for payers, negative for sharers. */
  amount: number;
}

export interface Payment {
  id: string;
  description: string;
  /** In currency units, at most two decimals. */
  amount: number;
  /** ISO timestamp. The user can change it when editing. */
  created: string;
  modified: string;
  dues: StoredDue[];
  /**
   * "equal" (default): shares were divided with the legacy algorithm.
   * "custom": the user set each person's share by hand.
   */
  split?: "equal" | "custom";
  /**
   * A settle-up payment ("Mark paid"): the debtor paid, shared only by the
   * creditor. It is an ordinary payment to the algorithms, which never read
   * this flag; it only changes how the payment is shown and keeps it out of
   * the spent and received totals.
   */
  settlement?: true;
}

/**
 * One line in an event's change history. There are no accounts, so it says
 * what changed and when, not who changed it.
 */
export type ChangeEntry = { at: string } & (
  | { kind: "eventRenamed"; from: string; to: string }
  | { kind: "personAdded" | "personRemoved"; name: string }
  | { kind: "personRenamed"; from: string; to: string }
  | { kind: "personRestored"; name: string }
  | { kind: "expenseAdded" | "expenseDeleted" | "expenseRestored"; description: string; amount: number }
  | {
      kind: "expenseEdited";
      description: string;
      amount: number;
      /** What changed. Old values are kept for the description and amount. */
      changed: Array<"description" | "amount" | "date" | "people">;
      fromDescription?: string;
      fromAmount?: number;
    }
);

export interface MassikassiEvent {
  /** The long random event code. It is also the document id and partition key. */
  id: string;
  name: string;
  createdBy: string;
  created: string;
  participants: Participant[];
  payments: Payment[];
  /** Recent changes, oldest first, at most LIMITS.changeLog entries. Missing in events made before it existed. */
  log?: ChangeEntry[];
}

export const LIMITS = {
  eventName: 100,
  participantName: 20,
  description: 200,
  maxAmount: 99_999_999.99,
  maxParticipants: 50,
  maxPayments: 2000,
  /** Cosmos DB documents can be at most 2 MB; stay safely under it. */
  maxEventBytes: 1_800_000,
  /** Change history entries kept per event (about 150 bytes each). */
  changeLog: 100,
} as const;

/**
 * Reads an amount typed with either decimal separator: "12.50", "12,50",
 * "1 234,5". Returns the amount in currency units, or undefined if it isn't
 * a positive number with at most two decimals. Thousands separators other
 * than spaces are not accepted, because "1,234" would be ambiguous.
 */
export function parseAmountInput(input: unknown, allowZero = false, allowNegative = false): number | undefined {
  if (typeof input === "number") input = String(input);
  if (typeof input !== "string") return undefined;
  // Intl formats negatives with U+2212 (e.g. "−10" in Finnish); accept it and "-".
  const raw = input.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".").replace("\u2212", "-");
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) return undefined;
  const amount = Number(raw);
  if (amount === 0) return allowZero ? 0 : undefined;
  return amount > 0 || allowNegative ? amount : undefined;
}

/**
 * Money spent (positive amounts) and money received (negative amounts, as a
 * positive number) in cents. For display only; the settlement doesn't use it.
 */
export function moneyTotals(
  payments: ReadonlyArray<Pick<Payment, "amount" | "settlement">>,
): { spent: number; received: number } {
  let spent = 0;
  let received = 0;
  for (const { amount, settlement } of payments) {
    // Paying a debt back is neither spending nor receiving.
    if (settlement) continue;
    const cents = toCents(amount);
    if (cents > 0) spent += cents;
    else received -= cents;
  }
  return { spent, received };
}

/** Payments newest first, as the legacy API returned them (ORDER BY created DESC). */
export function paymentsNewestFirst(payments: ReadonlyArray<Payment>): Payment[] {
  return [...payments].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
}

/**
 * Builds the dues for a payment. Payers and sharers are both taken in
 * participant order, which decides who gets the leftover cents.
 */
export function divideAmong(
  participants: ReadonlyArray<Participant>,
  amount: number,
  payerIds: ReadonlyArray<string>,
  sharerIds: ReadonlyArray<string>,
): StoredDue[] {
  const dues: DueInput[] = [
    ...participants.filter((p) => payerIds.includes(p.id)).map((p) => ({ id: p.id, name: p.name, payer: true })),
    ...participants.filter((p) => sharerIds.includes(p.id)).map((p) => ({ id: p.id, name: p.name, payer: false })),
  ];
  return dividePayment({ amount, dues }).map((d) => ({ participantId: d.id, payer: d.payer, amount: d.amount }));
}

/** Whole cents from an amount in currency units. */
export const toCents = (units: number) => Math.round(units * 100);

/**
 * Builds the dues for a payment whose shares the user set by hand.
 * `shares` maps participant id to cents; people with 0 cents are left out.
 * The shares must add up to the amount (negative shares for a negative amount). Payers still split what they paid
 * with the legacy algorithm. Order: sharers, then payers, as in divideAmong.
 */
export function divideCustom(
  participants: ReadonlyArray<Participant>,
  amount: number,
  payerIds: ReadonlyArray<string>,
  shares: ReadonlyMap<string, number>,
): StoredDue[] {
  const total = [...shares.values()].reduce((a, b) => a + b, 0);
  if (total !== toCents(amount)) throw new Error("Shares must add up to the amount");
  const sharers: StoredDue[] = participants
    .filter((p) => (shares.get(p.id) ?? 0) !== 0)
    .map((p) => ({ participantId: p.id, payer: false, amount: -(shares.get(p.id)! / 100) }));
  const payers = divideAmong(participants, amount, payerIds, []);
  return [...sharers, ...payers];
}

export function toResolvable(event: MassikassiEvent): ResolvablePayment[] {
  const names = new Map(event.participants.map((p) => [p.id, p.name]));
  return paymentsNewestFirst(event.payments).map((payment) => ({
    amount: payment.amount,
    sharers: payment.dues.map((d) => ({ name: names.get(d.participantId) ?? "?", amount: d.amount })),
  }));
}

export function settle(event: MassikassiEvent): Resolution {
  return resolve(toResolvable(event));
}
