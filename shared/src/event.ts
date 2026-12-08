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
}

export interface MassikassiEvent {
  /** The long random event code. It is also the document id and partition key. */
  id: string;
  name: string;
  createdBy: string;
  created: string;
  participants: Participant[];
  payments: Payment[];
}

export const LIMITS = {
  eventName: 100,
  participantName: 20,
  description: 200,
  maxAmount: 99_999_999.99,
  maxParticipants: 100,
  maxPayments: 2000,
} as const;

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
