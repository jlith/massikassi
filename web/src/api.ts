import type { MassikassiEvent, Participant, Payment } from "../../shared/src/event";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(method: string, path: string, body?: unknown): Promise<MassikassiEvent> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as MassikassiEvent;
}

export interface PaymentInput {
  description: string;
  amount: string;
  payerIds: string[];
  /** Equal split between these people... */
  sharerIds?: string[];
  /** ...or each person's share set by hand, by participant id. */
  shares?: Record<string, string>;
  created?: string;
  /** A settle-up payment ("Mark paid"): one payer, one person paid back in sharerIds. */
  settlement?: true;
  /** When editing: the `modified` time of the version that was opened, so a newer edit isn't overwritten. */
  ifModified?: string;
}

export const api = {
  createEvent: (body: { name: string; creatorName: string; email?: string }) => request("POST", "events", body),
  getEvent: (code: string) => request("GET", `events/${code}`),
  renameEvent: (code: string, name: string) => request("PATCH", `events/${code}`, { name }),
  addParticipant: (code: string, name: string) => request("POST", `events/${code}/participants`, { name }),
  renameParticipant: (code: string, id: string, name: string) =>
    request("PATCH", `events/${code}/participants/${id}`, { name }),
  removeParticipant: (code: string, id: string) => request("DELETE", `events/${code}/participants/${id}`),
  addPayment: (code: string, body: PaymentInput) => request("POST", `events/${code}/payments`, body),
  editPayment: (code: string, id: string, body: PaymentInput) => request("PUT", `events/${code}/payments/${id}`, body),
  restorePayment: (code: string, payment: Payment) => request("POST", `events/${code}/restore`, { payment }),
  restoreParticipant: (code: string, participant: Participant) =>
    request("POST", `events/${code}/restore`, { participant }),
  deletePayment: (code: string, id: string, ifModified: string) =>
    request("DELETE", `events/${code}/payments/${id}?ifModified=${encodeURIComponent(ifModified)}`),
};
