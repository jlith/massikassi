import { randomBytes, randomUUID } from "node:crypto";
import { isReservedName } from "../../shared/src/costSharing";
import { divideAmong, divideCustom, LIMITS, parseAmountInput, toCents, type MassikassiEvent, type Payment } from "../../shared/src/event";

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
  if (!payment) throw new HttpError(404, "Payment not found");
  return payment;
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

export function renameEvent(event: MassikassiEvent, body: Body): MassikassiEvent {
  return { ...event, name: text(body, "name", LIMITS.eventName, "Event name") };
}

export function addParticipant(event: MassikassiEvent, body: Body): MassikassiEvent {
  if (event.participants.length >= LIMITS.maxParticipants) throw bad(`An event can have at most ${LIMITS.maxParticipants} people`);
  const name = participantName(body, "name", event);
  return { ...event, participants: [...event.participants, { id: randomUUID(), name }] };
}

export function renameParticipant(event: MassikassiEvent, participantId: string, body: Body): MassikassiEvent {
  if (!event.participants.some((p) => p.id === participantId)) throw new HttpError(404, "Person not found");
  const name = participantName(body, "name", event, participantId);
  return {
    ...event,
    participants: event.participants.map((p) => (p.id === participantId ? { ...p, name } : p)),
  };
}

export function removeParticipant(event: MassikassiEvent, participantId: string): MassikassiEvent {
  if (!event.participants.some((p) => p.id === participantId)) throw new HttpError(404, "Person not found");
  if (event.payments.some((pay) => pay.dues.some((d) => d.participantId === participantId))) {
    throw new HttpError(409, "This person is part of a payment. Remove them from those payments first.");
  }
  if (event.participants.length === 1) throw new HttpError(409, "An event needs at least one person");
  return { ...event, participants: event.participants.filter((p) => p.id !== participantId) };
}

function paymentFields(event: MassikassiEvent, body: Body) {
  const description = text(body, "description", LIMITS.description, "Description");
  const amount = parseAmount(body.amount);
  const payerIds = ids(body, "payerIds", event, "Paid by");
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
  return { ...event, payments: [...event.payments, payment] };
}

export function editPayment(event: MassikassiEvent, paymentId: string, body: Body, now = new Date()): MassikassiEvent {
  const existing = findPayment(event, paymentId);
  const fields = paymentFields(event, body);
  const updated: Payment = {
    ...existing,
    ...fields,
    created: timestamp(body.created, existing.created),
    modified: now.toISOString(),
  };
  return { ...event, payments: event.payments.map((p) => (p.id === paymentId ? updated : p)) };
}

export function deletePayment(event: MassikassiEvent, paymentId: string): MassikassiEvent {
  findPayment(event, paymentId);
  return { ...event, payments: event.payments.filter((p) => p.id !== paymentId) };
}
