import { randomBytes, randomUUID } from "node:crypto";
import { isReservedName } from "../../shared/src/costSharing";
import {
  divideAmong,
  divideCustom,
  LIMITS,
  parseAmountInput,
  toCents,
  type ChangeEntry,
  type MassikassiEvent,
  type Payment,
} from "../../shared/src/event";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const bad = (message: string) => new HttpError(400, message);

/** 128 random bits, URL safe, 22 characters. Unguessable, unlike the legacy 3-4 character hash. */
export function newEventCode(): string {
  return randomBytes(16).toString("base64url");
}

export const EVENT_CODE_PATTERN = /^[A-Za-z0-9_-]{22}$/;

type Body = Record<string, unknown>;

function text(body: Body, field: string, max: number, label: string): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "") throw bad(`${label} is required`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw bad(`${label} can be at most ${max} characters`);
  return trimmed;
}

function participantName(body: Body, field: string, event?: MassikassiEvent, exceptId?: string): string {
  const name = text(body, field, LIMITS.participantName, "Name");
  if (isReservedName(name)) throw bad(`"${name}" can't be used as a name`);
  if (event?.participants.some((p) => p.name === name && p.id !== exceptId)) {
    throw new HttpError(409, `${name} is already in this event`);
  }
  return name;
}

/** Parses an amount like 12, "12.5", "12,50" or "-12". At most two decimals, not zero. */
export function parseAmount(value: unknown): number {
  const amount = parseAmountInput(value, false, true);
  if (amount === undefined) throw bad("Amount must be a number other than zero with at most two decimals");
  if (Math.abs(amount) > LIMITS.maxAmount) throw bad("Amount is too large");
  return amount;
}

function ids(body: Body, field: string, event: MassikassiEvent, label: string): string[] {
  const value = body[field];
  if (!Array.isArray(value) || value.length === 0) throw bad(`Pick at least one person for "${label}"`);
  const known = new Set(event.participants.map((p) => p.id));
  for (const id of value) {
    if (typeof id !== "string" || !known.has(id)) throw bad(`Unknown person in "${label}"`);
  }
  return [...new Set(value as string[])];
}

function timestamp(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === "") return fallback;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw bad("Date is not valid");
  return date.toISOString();
}

function findPayment(event: MassikassiEvent, paymentId: string): Payment {
  const payment = event.payments.find((p) => p.id === paymentId);
  if (!payment) throw new HttpError(404, "This expense isn't there any more. Someone else may have deleted it.");
  return payment;
}

/**
 * Optimistic concurrency for one payment: the client says which version of
 * the payment it opened (its `modified` time), and the change is refused if
 * someone else saved the payment since. Old clients that send nothing are let through.
 */
function checkVersion(payment: Payment, expected: unknown) {
  if (expected === undefined || expected === null || expected === "") return;
  if (expected !== payment.modified) {
    throw new HttpError(409, "Someone else changed this expense after you opened it. Close it and open it again to see their changes.");
  }
}

// Distributes over the union, so each kind keeps its own fields.
type NewEntry = ChangeEntry extends infer E ? (E extends ChangeEntry ? Omit<E, "at"> : never) : never;

/** Adds a line to the event's change history, keeping only the newest entries. */
function logged(event: MassikassiEvent, entry: NewEntry, now: Date): MassikassiEvent {
  const log = [...(event.log ?? []), { ...entry, at: now.toISOString() } as ChangeEntry];
  return { ...event, log: log.slice(-LIMITS.changeLog) };
}

export function createEvent(body: Body, now = new Date()): MassikassiEvent {
  const name = text(body, "name", LIMITS.eventName, "Event name");
  const creator = participantName(body, "creatorName");
  return {
    id: newEventCode(),
    name,
    createdBy: creator,
    created: now.toISOString(),
    participants: [{ id: randomUUID(), name: creator }],
    payments: [],
  };
}

export function renameEvent(event: MassikassiEvent, body: Body, now = new Date()): MassikassiEvent {
  const name = text(body, "name", LIMITS.eventName, "Event name");
  if (name === event.name) return event;
  return logged({ ...event, name }, { kind: "eventRenamed", from: event.name, to: name }, now);
}

export function addParticipant(event: MassikassiEvent, body: Body, now = new Date()): MassikassiEvent {
  if (event.participants.length >= LIMITS.maxParticipants) throw bad(`An event can have at most ${LIMITS.maxParticipants} people`);
  const name = participantName(body, "name", event);
  return logged({ ...event, participants: [...event.participants, { id: randomUUID(), name }] }, { kind: "personAdded", name }, now);
}

export function renameParticipant(event: MassikassiEvent, participantId: string, body: Body, now = new Date()): MassikassiEvent {
  const person = event.participants.find((p) => p.id === participantId);
  if (!person) throw new HttpError(404, "Person not found");
  const name = participantName(body, "name", event, participantId);
  if (name === person.name) return event;
  return logged(
    { ...event, participants: event.participants.map((p) => (p.id === participantId ? { ...p, name } : p)) },
    { kind: "personRenamed", from: person.name, to: name },
    now,
  );
}

export function removeParticipant(event: MassikassiEvent, participantId: string, now = new Date()): MassikassiEvent {
  const person = event.participants.find((p) => p.id === participantId);
  if (!person) throw new HttpError(404, "Person not found");
  if (event.payments.some((pay) => pay.dues.some((d) => d.participantId === participantId))) {
    throw new HttpError(409, "This person is part of a payment. Remove them from those payments first.");
  }
  if (event.participants.length === 1) throw new HttpError(409, "An event needs at least one person");
  return logged(
    { ...event, participants: event.participants.filter((p) => p.id !== participantId) },
    { kind: "personRemoved", name: person.name },
    now,
  );
}

function paymentFields(event: MassikassiEvent, body: Body) {
  const description = text(body, "description", LIMITS.description, "Description");
  const amount = parseAmount(body.amount);
  const payerIds = ids(body, "payerIds", event, "Paid by");
  if (body.settlement === true) {
    // "Mark paid": one person pays one other person back. Divided like any payment.
    const sharerIds = ids(body, "sharerIds", event, "Paid to");
    if (amount < 0 || payerIds.length !== 1 || sharerIds.length !== 1 || payerIds[0] === sharerIds[0] || body.shares) {
      throw bad("A settle-up payment goes from one person to one other person");
    }
    return {
      description,
      amount,
      split: "equal" as const,
      settlement: true as const,
      dues: divideAmong(event.participants, amount, payerIds, sharerIds),
    };
  }
  if (body.shares === undefined || body.shares === null) {
    const sharerIds = ids(body, "sharerIds", event, "Shared by");
    return { description, amount, split: "equal" as const, dues: divideAmong(event.participants, amount, payerIds, sharerIds) };
  }
  const shares = customShares(event, body.shares);
  const allocated = [...shares.values()].reduce((a, b) => a + b, 0);
  if (allocated === 0) throw bad(`Pick at least one person for "Shared by"`);
  // Shares go the same way as the amount: all positive, or all negative for a negative amount.
  if ([...shares.values()].some((cents) => cents * amount < 0)) throw bad("Each share must have the same sign as the amount");
  if (allocated !== toCents(amount)) throw bad("The shares must add up to the amount");
  return { description, amount, split: "custom" as const, dues: divideCustom(event.participants, amount, payerIds, shares) };
}

/** { participantId: amount } -> Map of participantId to cents. */
function customShares(event: MassikassiEvent, value: unknown): Map<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("Shares are not valid");
  const known = new Set(event.participants.map((p) => p.id));
  const shares = new Map<string, number>();
  for (const [id, raw] of Object.entries(value)) {
    if (!known.has(id)) throw bad(`Unknown person in "Shared by"`);
    const share = parseAmountInput(raw, true, true);
    if (share === undefined) throw bad("Each share must be a number with at most two decimals");
    shares.set(id, toCents(share));
  }
  return shares;
}

export function addPayment(event: MassikassiEvent, body: Body, now = new Date()): MassikassiEvent {
  if (event.payments.length >= LIMITS.maxPayments) throw bad("This event has too many payments");
  const fields = paymentFields(event, body);
  const stamp = now.toISOString();
  const payment: Payment = { id: randomUUID(), ...fields, created: timestamp(body.created, stamp), modified: stamp };
  return logged(
    { ...event, payments: [...event.payments, payment] },
    { kind: "expenseAdded", description: payment.description, amount: payment.amount },
    now,
  );
}

export function editPayment(event: MassikassiEvent, paymentId: string, body: Body, now = new Date()): MassikassiEvent {
  const existing = findPayment(event, paymentId);
  checkVersion(existing, body.ifModified);
  const fields = paymentFields(event, body);
  const { settlement: _wasSettlement, ...rest } = existing;
  const updated: Payment = {
    ...rest,
    ...fields,
    created: timestamp(body.created, existing.created),
    // Always later than before, even within the same millisecond: it doubles as the version clients send back.
    modified: new Date(Math.max(now.getTime(), Date.parse(existing.modified) + 1)).toISOString(),
  };
  const changed = changedFields(existing, updated);
  if (changed.length === 0) return event;
  return logged(
    { ...event, payments: event.payments.map((p) => (p.id === paymentId ? updated : p)) },
    {
      kind: "expenseEdited",
      description: updated.description,
      amount: updated.amount,
      changed,
      ...(changed.includes("description") ? { fromDescription: existing.description } : {}),
      ...(changed.includes("amount") ? { fromAmount: existing.amount } : {}),
    },
    now,
  );
}

function changedFields(before: Payment, after: Payment) {
  const changed: Array<"description" | "amount" | "date" | "people"> = [];
  if (before.description !== after.description) changed.push("description");
  if (before.amount !== after.amount) changed.push("amount");
  if (before.created !== after.created) changed.push("date");
  const dues = (p: Payment) =>
    JSON.stringify([...p.dues].map((d) => [d.participantId, d.payer, d.amount]).sort());
  // Who paid, who shares and how much each, apart from what a new amount alone explains.
  if (dues(before) !== dues(after) && !(changed.includes("amount") && sameRoles(before, after))) changed.push("people");
  return changed;
}

/** Same payers and sharers, and both split equally: only the amount moved the shares. */
function sameRoles(a: Payment, b: Payment) {
  const roles = (p: Payment) => JSON.stringify(p.dues.map((d) => [d.participantId, d.payer]).sort());
  return roles(a) === roles(b) && a.split !== "custom" && b.split !== "custom";
}

export function deletePayment(event: MassikassiEvent, paymentId: string, ifModified?: unknown, now = new Date()): MassikassiEvent {
  const payment = findPayment(event, paymentId);
  checkVersion(payment, ifModified);
  return logged(
    { ...event, payments: event.payments.filter((p) => p.id !== paymentId) },
    { kind: "expenseDeleted", description: payment.description, amount: payment.amount },
    now,
  );
}

/**
 * Puts back an expense that was just deleted (Undo), exactly as it was: same
 * id, date and dues. Nothing is divided again, so the numbers come back
 * unchanged. The dues are checked to add up, so a restore can't unbalance the event.
 */
export function restorePayment(event: MassikassiEvent, body: Body, now = new Date()): MassikassiEvent {
  const value = body.payment as Record<string, unknown> | undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("Nothing to restore");
  if (event.payments.length >= LIMITS.maxPayments) throw bad("This event has too many payments");
  const id = value.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw bad("Nothing to restore");
  // Restoring twice (a double tap on Undo) changes nothing.
  if (event.payments.some((p) => p.id === id)) return event;
  const description = text(value, "description", LIMITS.description, "Description");
  const amount = parseAmount(value.amount);
  const created = timestamp(value.created, now.toISOString());
  const known = new Set(event.participants.map((p) => p.id));
  if (!Array.isArray(value.dues) || value.dues.length === 0) throw bad("Nothing to restore");
  const dues = value.dues.map((d: unknown) => {
    const due = d as Record<string, unknown>;
    const cents = parseAmountInput(due?.amount, true, true);
    if (typeof due?.participantId !== "string" || !known.has(due.participantId)) {
      throw new HttpError(409, "Someone in this expense has been removed from the event, so it can't be restored.");
    }
    if (typeof due.payer !== "boolean" || cents === undefined) throw bad("Nothing to restore");
    return { participantId: due.participantId, payer: due.payer, amount: cents };
  });
  const sum = (payer: boolean) => dues.filter((d) => d.payer === payer).reduce((a, d) => a + toCents(d.amount), 0);
  if (sum(true) !== toCents(amount) || sum(false) !== -toCents(amount)) throw bad("Nothing to restore");
  const payment: Payment = {
    id,
    description,
    amount,
    created,
    modified: now.toISOString(),
    dues,
    ...(value.split === "custom" ? { split: "custom" as const } : {}),
    ...(value.settlement === true ? { settlement: true as const } : {}),
  };
  return logged({ ...event, payments: [...event.payments, payment] }, { kind: "expenseRestored", description, amount }, now);
}

/** Puts back a person who was just removed (Undo), with the same id. */
export function restoreParticipant(event: MassikassiEvent, body: Body, now = new Date()): MassikassiEvent {
  const value = body.participant as Record<string, unknown> | undefined;
  const id = value?.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw bad("Nothing to restore");
  if (event.participants.some((p) => p.id === id)) return event;
  if (event.participants.length >= LIMITS.maxParticipants) throw bad(`An event can have at most ${LIMITS.maxParticipants} people`);
  const name = participantName(value as Body, "name", event);
  return logged({ ...event, participants: [...event.participants, { id, name }] }, { kind: "personRestored", name }, now);
}
