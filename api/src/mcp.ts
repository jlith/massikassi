/**
 * A small Model Context Protocol (MCP) server for one event, so an AI tool
 * (Claude, ChatGPT, …) can read the event and add expenses on the user's
 * behalf, for example from a photo of a receipt.
 *
 * Transport: Streamable HTTP, answering every POST with one JSON object. That
 * is all Static Web Apps managed functions can do (no long-lived streams), and
 * all these tools need. There are no protocol sessions, so any Function
 * instance can answer any request.
 *
 * Protocol versions: both eras are served on the same URL.
 *  - Modern (2026-07-28): no handshake; every request carries its version in
 *    params._meta and the MCP-Protocol-Version / Mcp-Method / Mcp-Name headers.
 *  - Legacy (2025-03-26 … 2025-11-25): initialize, then tools/list and tools/call.
 *
 * Written by hand instead of with @modelcontextprotocol/sdk: the protocol
 * part is a few JSON-RPC methods, and the SDK would add a dozen packages.
 *
 * Two addresses:
 *  - /api/mcp: one connector for every event. Each tool takes the event's
 *    link (or its code), so the AI can work with many events and remember
 *    their links.
 *  - /api/mcp/{code}: one event; the event parameter is optional there.
 * Access: the event code is the key, exactly like the event link.
 * All money math happens in the domain functions the web app uses; the AI
 * only sends amounts, names and dates.
 */
import { settle, moneyTotals, paymentsNewestFirst, toCents, LIMITS, type MassikassiEvent, type Payment } from "../../shared/src/event";
import * as domain from "./domain";
import { EVENT_CODE_PATTERN, HttpError } from "./domain";
import type { EventStore } from "./store";

export const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];

const SERVER_INFO = { name: "massikassi", title: "MASSIKASSI", version: "1.0.0" };
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

const COMMON_INSTRUCTIONS = [
  "Call get_event first to see the people (by name), expenses, balances and who should pay whom.",
  "People are referred to by their names in the event. MASSIKASSI has no accounts and doesn't know which person the user is, so ask the user rather than assume.",
  "Before adding expenses from a receipt or other material, confirm with the user who paid and who shared each item.",
  "MASSIKASSI divides amounts and settles debts itself. Send amounts only, in the event's currency, with at most two decimals.",
  "Every change shows in the event's change history, and the user can delete or edit expenses in the MASSIKASSI app.",
];

const GENERAL_INSTRUCTIONS = [
  "This server reads and edits MASSIKASSI cost-sharing events. There are no accounts: an event is reached through its link, like https://<site>/e/<code>, which the user gets from the event's Share link button.",
  "Every tool takes the event's link (or just its code) in the event parameter. If it isn't clear which event the user means, ask, and ask for the link if you don't have it.",
  "If you can remember things between conversations, you may remember the names and links of events the user gives you, so they can later just say which event to use.",
  ...COMMON_INSTRUCTIONS,
].join(" ");

const SINGLE_EVENT_INSTRUCTIONS = [
  "This server reads and edits one MASSIKASSI cost-sharing event: the one in its URL. The event parameter of the tools can be left out.",
  ...COMMON_INSTRUCTIONS,
].join(" ");

// JSON-RPC and MCP error codes.
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;
const EVENT_NOT_FOUND = -32000;

export interface McpHttpRequest {
  method: string;
  /** Case-insensitive header lookup. */
  header(name: string): string | null;
  body: string;
  /** The event code from the URL, or undefined for the general address /api/mcp. */
  code: string | undefined;
  /** Where the app is served, for the event link, e.g. https://massikassi.example. */
  appUrl: string;
}

export interface McpHttpResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Id = string | number | null;
type JsonObject = Record<string, unknown>;

class RpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly status = 200,
    public readonly data?: unknown,
  ) {
    super(message);
  }
}

const isObject = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

const rpcError = (id: Id, e: RpcError): McpHttpResponse => ({
  status: e.status,
  body: { jsonrpc: "2.0", id, error: { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) } },
});

/**
 * Origin check required by the transport (against DNS rebinding). Server-side
 * clients send no Origin; a browser may only call from the app's own origin.
 */
function originAllowed(request: McpHttpRequest): boolean {
  const origin = request.header("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.appUrl).host;
  } catch {
    return false;
  }
}

/** Decodes the `=?base64?…?=` form that MCP headers use for non-ASCII values. */
function headerValue(value: string): string {
  const m = value.match(/^=\?base64\?(.*)\?=$/);
  return m ? Buffer.from(m[1], "base64").toString("utf8") : value;
}

export async function handleMcp(request: McpHttpRequest, store: EventStore): Promise<McpHttpResponse> {
  if (!originAllowed(request)) {
    return rpcError(null, new RpcError(INVALID_REQUEST, "Origin not allowed", 403));
  }
  // No server-to-client stream and no sessions to end.
  if (request.method !== "POST") return { status: 405, headers: { Allow: "POST" } };
  if (request.code !== undefined && !EVENT_CODE_PATTERN.test(request.code)) {
    return rpcError(null, new RpcError(EVENT_NOT_FOUND, "Event not found. Check the MCP URL.", 404));
  }

  let message: unknown;
  try {
    message = JSON.parse(request.body);
  } catch {
    return rpcError(null, new RpcError(PARSE_ERROR, "Parse error", 400));
  }
  if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    // Batches were removed from MCP in 2025-06-18; responses are never sent to a server.
    return rpcError(null, new RpcError(INVALID_REQUEST, "Expected one JSON-RPC request or notification", 400));
  }
  // A notification (notifications/initialized, notifications/cancelled, …): nothing to do.
  if (!("id" in message)) return { status: 202 };
  const id = message.id as Id;
  if (typeof id !== "string" && typeof id !== "number") {
    return rpcError(null, new RpcError(INVALID_REQUEST, "Request id must be a string or a number", 400));
  }

  try {
    const result = await dispatch(request, message, store);
    return { status: 200, body: { jsonrpc: "2.0", id, result } };
  } catch (e) {
    if (e instanceof RpcError) return rpcError(id, e);
    throw e;
  }
}

async function dispatch(request: McpHttpRequest, message: JsonObject, store: EventStore): Promise<JsonObject> {
  const method = message.method as string;
  const params = isObject(message.params) ? message.params : {};
  const meta = isObject(params._meta) ? params._meta : {};
  const modernVersion = meta[META_VERSION];
  const modern = modernVersion !== undefined;

  if (modern) {
    // Modern requests mirror the body into headers; they must agree.
    if (modernVersion !== MODERN_VERSION) {
      throw new RpcError(UNSUPPORTED_VERSION, "Unsupported protocol version", 400, {
        supported: SUPPORTED_VERSIONS,
        requested: modernVersion,
      });
    }
    const mismatch = (what: string) => new RpcError(HEADER_MISMATCH, `Header mismatch: ${what}`, 400);
    if (request.header("mcp-protocol-version") !== modernVersion) throw mismatch("MCP-Protocol-Version");
    if (request.header("mcp-method") !== method) throw mismatch("Mcp-Method");
    if (method === "tools/call") {
      const name = request.header("mcp-name");
      if (name === null || headerValue(name) !== params.name) throw mismatch("Mcp-Name");
    }
  } else {
    const version = request.header("mcp-protocol-version");
    if (version !== null && !LEGACY_VERSIONS.includes(version) && method !== "initialize") {
      throw new RpcError(INVALID_REQUEST, `Unsupported protocol version ${version}`, 400, { supported: SUPPORTED_VERSIONS, requested: version });
    }
  }

  // Modern results say they are complete and who answered.
  const finish = (result: JsonObject): JsonObject =>
    modern ? { resultType: "complete", ...result, _meta: { [META_SERVER_INFO]: SERVER_INFO } } : result;
  const capabilities = { tools: { listChanged: false } };
  const general = request.code === undefined;
  const instructions = general ? GENERAL_INSTRUCTIONS : SINGLE_EVENT_INSTRUCTIONS;
  // Fail at connect time if an event address is wrong, rather than at the first tool call.
  const checkEvent = async () => {
    if (request.code !== undefined) await loadEvent(store, request.code);
  };

  switch (method) {
    case "server/discover":
      await checkEvent();
      return {
        resultType: "complete",
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities,
        instructions,
        _meta: { [META_SERVER_INFO]: SERVER_INFO },
        ttlMs: 3_600_000,
        cacheScope: "public",
      };
    case "initialize": {
      await checkEvent();
      const asked = params.protocolVersion;
      const protocolVersion = typeof asked === "string" && LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0];
      return { protocolVersion, capabilities, serverInfo: SERVER_INFO, instructions };
    }
    case "ping":
      return {};
    case "tools/list":
      return finish({ tools: toolsFor(general), ...(modern ? { ttlMs: 3_600_000, cacheScope: "public" } : {}) });
    case "tools/call": {
      const name = params.name;
      const tool = typeof name === "string" ? HANDLERS[name] : undefined;
      if (!tool) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${String(name)}`);
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!isObject(args)) throw new RpcError(INVALID_PARAMS, "Tool arguments must be an object");
      return finish(await callTool(tool, args, request, store));
    }
    default:
      // Modern servers answer unknown methods with HTTP 404.
      throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`, modern ? 404 : 200);
  }
}

async function loadEvent(store: EventStore, code: string): Promise<MassikassiEvent> {
  const event = await store.get(code);
  if (!event) throw new RpcError(EVENT_NOT_FOUND, "Event not found. Check the MCP URL.", 404);
  return event;
}

/** Tool failures go back to the model as a result it can read and act on, not as a protocol error. */
async function callTool(tool: ToolHandler, args: JsonObject, request: McpHttpRequest, store: EventStore): Promise<JsonObject> {
  try {
    const code = eventCodeFrom(args.event, request.code);
    const output = await tool(args, { store, code, link: `${request.appUrl}/e/${code}` });
    return { content: [{ type: "text", text: JSON.stringify(output, null, 1) }], structuredContent: output, isError: false };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404 && e.message === "Event not found") {
      return { content: [{ type: "text", text: NO_SUCH_EVENT }], isError: true };
    }
    if (e instanceof HttpError || e instanceof ToolError) {
      return { content: [{ type: "text", text: e.message }], isError: true };
    }
    throw e;
  }
}

// ---------------------------------------------------------------- tools

class ToolError extends Error {}

const NO_SUCH_EVENT = "There is no event with that link or code. Ask the user for the event's link (from its Share link button).";

/**
 * The event a tool works on: the `event` argument, given as the event's link
 * (https://…/e/<code>, also an MCP address …/api/mcp/<code>) or its bare
 * code, or else the event in the URL.
 */
export function eventCodeFrom(value: unknown, fromUrl: string | undefined): string {
  if (value === undefined || value === null || value === "") {
    if (fromUrl !== undefined) return fromUrl;
    throw new ToolError(`Give the event's link (or its code) in "event". Ask the user which event to use if you don't know.`);
  }
  if (typeof value !== "string") throw new ToolError(`"event" must be the event's link or its code`);
  const text = value.trim();
  if (EVENT_CODE_PATTERN.test(text)) return text;
  const m = text.match(/\/(?:e|api\/mcp)\/([A-Za-z0-9_-]{22})(?=$|[/?#])/);
  if (m) return m[1];
  throw new ToolError(`"${text.slice(0, 100)}" is not a MASSIKASSI event link. It looks like https://<site>/e/<code>.`);
}

interface ToolContext {
  store: EventStore;
  code: string;
  link: string;
}
type ToolHandler = (args: JsonObject, ctx: ToolContext) => Promise<JsonObject>;

const nameList = (event: MassikassiEvent) => event.participants.map((p) => p.name).join(", ");

/** A person's id from their name: exact match first, then ignoring case and extra spaces. */
function personId(event: MassikassiEvent, name: unknown, field: string): string {
  if (typeof name !== "string" || name.trim() === "") throw new ToolError(`"${field}" must be a person's name`);
  const exact = event.participants.find((p) => p.name === name);
  if (exact) return exact.id;
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const matches = event.participants.filter((p) => norm(p.name) === norm(name));
  if (matches.length === 1) return matches[0].id;
  throw new ToolError(`"${name}" is not in this event. The people are: ${nameList(event)}. Use add_person to add someone new.`);
}

function people(event: MassikassiEvent, value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new ToolError(`"${field}" must be a list of at least one name`);
  return value.map((name) => personId(event, name, field));
}

/**
 * "2026-12-08" or a full ISO time -> ISO time. A bare date is stored at noon
 * UTC, which shows as that date in every time zone from UTC-11 to UTC+11. The
 * current minutes and seconds are added so expenses on one day keep the order
 * they were added in.
 */
export function expenseDate(value: unknown, now = new Date()): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ToolError(`"date" must be a date like 2026-12-08`);
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12, now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds()));
    if (date.getUTCDate() !== +m[3]) throw new ToolError(`"date" is not a valid date`);
    return date.toISOString();
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ToolError(`"date" must be a date like 2026-12-08`);
  return date.toISOString();
}

const units = (cents: number) => cents / 100;

function describePayment(event: MassikassiEvent, payment: Payment) {
  const name = (id: string) => event.participants.find((p) => p.id === id)?.name ?? "?";
  return {
    id: payment.id,
    date: payment.created,
    description: payment.description,
    amount: payment.amount,
    ...(payment.settlement ? { kind: "paid back" } : {}),
    split: payment.split ?? "equal",
    paidBy: payment.dues.filter((d) => d.payer).map((d) => ({ name: name(d.participantId), amount: d.amount })),
    // Shares have the sign of the amount: positive for costs, negative for money received.
    sharedBy: payment.dues.filter((d) => !d.payer).map((d) => ({ name: name(d.participantId), share: units(-toCents(d.amount)) })),
  };
}

function summary(event: MassikassiEvent) {
  const { balance, transfers } = settle(event);
  const totals = moneyTotals(event.payments);
  return {
    // Everyone, also those in no expense yet, in the event's order.
    balances: event.participants.map((p) => ({ name: p.name, balance: units(balance.find((b) => b.name === p.name)?.balance ?? 0) })),
    settleUp: transfers.map((t) => ({ from: t.from, to: t.to, amount: units(t.amount) })),
    totals: { spent: units(totals.spent), received: units(totals.received) },
  };
}

const MAX_LISTED = 200;

const HANDLERS: Record<string, ToolHandler> = {
  async get_event(_args, { store, code, link }) {
    const event = await store.get(code);
    if (!event) throw new ToolError(NO_SUCH_EVENT);
    const payments = paymentsNewestFirst(event.payments);
    return {
      event: event.name,
      link,
      people: event.participants.map((p) => p.name),
      ...summary(event),
      expenseCount: payments.length,
      expenses: payments.slice(0, MAX_LISTED).map((p) => describePayment(event, p)),
      ...(payments.length > MAX_LISTED ? { note: `Only the newest ${MAX_LISTED} expenses are listed.` } : {}),
    };
  },

  async add_expense(args, { store, code }) {
    if (args.shared_by !== undefined && args.shares !== undefined) {
      throw new ToolError(`Give either "shared_by" (equal split) or "shares" (custom split), not both`);
    }
    if (args.shared_by === undefined && args.shares === undefined) {
      throw new ToolError(`Give "shared_by" (equal split) or "shares" (custom split)`);
    }
    const created = expenseDate(args.date);
    let before = new Set<string>();
    const event = await store.update(code, (current) => {
      before = new Set(current.payments.map((p) => p.id));
      const body: JsonObject = {
        description: args.description,
        amount: args.amount,
        payerIds: people(current, args.paid_by, "paid_by"),
        ...(created ? { created } : {}),
      };
      if (args.shares !== undefined) {
        if (!isObject(args.shares) || Object.keys(args.shares).length === 0) {
          throw new ToolError(`"shares" must map names to amounts, e.g. {"Anna": 12.5, "Ben": 7}`);
        }
        // Shares may be given unsigned, as in the app; they take the sign of the amount.
        const negative = String(args.amount).trim().startsWith("-");
        const shares: JsonObject = {};
        for (const [name, share] of Object.entries(args.shares)) {
          const id = personId(current, name, "shares");
          if (id in shares) throw new ToolError(`${name} is in "shares" twice`);
          shares[id] = typeof share === "number" && negative ? -Math.abs(share) : share;
        }
        body.shares = shares;
      } else {
        body.sharerIds = people(current, args.shared_by, "shared_by");
      }
      return domain.addPayment(current, body);
    });
    const added = event.payments.find((p) => !before.has(p.id))!;
    return { added: describePayment(event, added), ...summary(event) };
  },

  async add_person(args, { store, code }) {
    const event = await store.update(code, (current) => domain.addParticipant(current, { name: args.name }));
    return { added: event.participants[event.participants.length - 1].name, people: event.participants.map((p) => p.name) };
  },

  async mark_paid(args, { store, code }) {
    const created = expenseDate(args.date);
    let recorded = "";
    const event = await store.update(code, (current) => {
      const fromId = personId(current, args.from, "from");
      const toId = personId(current, args.to, "to");
      const from = current.participants.find((p) => p.id === fromId)!.name;
      const to = current.participants.find((p) => p.id === toId)!.name;
      let amount = args.amount;
      if (amount === undefined || amount === null || amount === "") {
        const transfer = settle(current).transfers.find((t) => t.from === from && t.to === to);
        if (!transfer) throw new ToolError(`${from} doesn't owe ${to} anything in the current settle-up. Give "amount" to record a payment anyway.`);
        amount = units(transfer.amount);
      }
      recorded = `${from} paid ${to} back`;
      // The same payment the app's "Mark paid" records.
      return domain.addPayment(current, {
        description: `${from} → ${to}`,
        amount,
        payerIds: [fromId],
        sharerIds: [toId],
        settlement: true,
        ...(created ? { created } : {}),
      });
    });
    const added = event.payments[event.payments.length - 1];
    return { recorded, amount: added.amount, ...summary(event) };
  },
};

const nameArray = (description: string) => ({
  type: "array",
  items: { type: "string" },
  minItems: 1,
  description,
});
const amountSchema = (description: string) => ({ type: "number", description });
const dateSchema = {
  type: "string",
  description: "Date of the expense as YYYY-MM-DD, e.g. from the receipt. Defaults to now.",
};

const eventSchema = (required: boolean) => ({
  type: "string",
  description: required
    ? "The event's link, like https://<site>/e/<code>, or just its code."
    : "Leave out to use this connector's event. Or another event's link, like https://<site>/e/<code>.",
});

/**
 * The tools, in a fixed order so clients can cache the list. On the general
 * address every tool needs the event; on an event's own address it's optional.
 */
export function toolsFor(general: boolean) {
  return TOOLS.map((tool) => ({
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: { event: eventSchema(general), ...tool.inputSchema.properties },
      required: [...(general ? ["event"] : []), ...(tool.inputSchema.required ?? [])],
    },
  }));
}

const TOOLS: Array<{ name: string; title: string; description: string; inputSchema: { type: "object"; properties: JsonObject; required?: string[]; additionalProperties: false }; annotations: JsonObject }> = [
  {
    name: "get_event",
    title: "Read the event",
    description:
      "Returns the event: its people (names), balances (positive = gets money back, negative = owes), settle-up payments (who should pay whom), totals and expenses, newest first. Call it first to learn the exact names.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "add_expense",
    title: "Add an expense",
    description:
      "Adds an expense. Give the people who paid and either shared_by (the amount is divided equally by MASSIKASSI) or shares (each person's exact share; they must add up to the amount). " +
      "Use a negative amount for money received, such as a refund. Several payers split what they paid equally. " +
      "Add one expense per receipt or purchase, not one per item, unless the user asks otherwise; use shares to give each person what they had.",
    inputSchema: {
      type: "object",
      properties: {
        description: { type: "string", maxLength: LIMITS.description, description: "What the expense was for, e.g. 'Groceries, K-Market'." },
        amount: amountSchema("Total amount with at most two decimals, e.g. 42.9. Negative for money received."),
        paid_by: nameArray("Names of the people who paid."),
        shared_by: nameArray("Names of the people who share the cost equally. Leave out when giving shares."),
        shares: {
          type: "object",
          additionalProperties: { type: "number" },
          description:
            "Custom split instead of shared_by: each person's share by name, e.g. {\"Anna\": 12.5, \"Ben\": 30.4}. Must add up to the amount, at most two decimals each.",
        },
        date: dateSchema,
      },
      required: ["description", "amount", "paid_by"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "add_person",
    title: "Add a person",
    description: `Adds a person to the event. Names are unique within an event, at most ${LIMITS.participantName} characters.`,
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", maxLength: LIMITS.participantName, description: "The person's name." } },
      required: ["name"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "mark_paid",
    title: "Mark a debt paid",
    description:
      "Records that one person paid another back, like the app's 'Mark paid'. Without an amount, records the full amount the settle-up says 'from' owes 'to'. Give a smaller amount for a partial payment.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Who paid the money back." },
        to: { type: "string", description: "Who received it." },
        amount: amountSchema("Amount paid back. Defaults to what the settle-up says."),
        date: dateSchema,
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];
