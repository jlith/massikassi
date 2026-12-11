import { type HttpHandler, type HttpRequest, type HttpResponseInit, type InvocationContext } from "@azure/functions";
import { settle, type MassikassiEvent } from "../../shared/src/event";
import { isSettled } from "../../shared/src/settled";
import * as domain from "./domain";
import { EVENT_CODE_PATTERN, HttpError } from "./domain";
import { EMAIL_PATTERN, inviteEmail, sendEmail } from "./email";
import { clientNetwork, consume, limits, RateLimitError } from "./rateLimit";
import { handleMcp } from "./mcp";
import { getCounter, getStore } from "./store";

const MAX_BODY_BYTES = 20_000;

async function readBody(request: HttpRequest): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, "Request is too large");
  if (raw.trim() === "") return {};
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // fall through
  }
  throw new HttpError(400, "Body must be a JSON object");
}

function eventCode(request: HttpRequest): string {
  const code = request.params.code ?? "";
  // A malformed code can never exist, so don't spend a database read on it.
  if (!EVENT_CODE_PATTERN.test(code)) throw new HttpError(404, "Event not found");
  return code;
}

const json = (status: number, body: unknown): HttpResponseInit => ({
  status,
  jsonBody: body,
  headers: { "Cache-Control": "no-store" },
});

function handle(fn: (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit>): HttpHandler {
  return async (request, context) => {
    try {
      return await fn(request, context);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      if (e instanceof RateLimitError) {
        const res = json(429, { error: "Too many requests from your network. Please try again later." });
        return { ...res, headers: { ...res.headers, "Retry-After": String(e.retryAfterSeconds) } };
      }
      context.error(e);
      return json(500, { error: "Something went wrong. Please try again." });
    }
  };
}

/** Runs one change against the event in the URL and returns the whole updated event. */
function mutate(change: (event: MassikassiEvent, request: HttpRequest, body: Record<string, unknown>) => MassikassiEvent) {
  return handle(async (request) => {
    const code = eventCode(request);
    const body = request.method === "DELETE" ? {} : await readBody(request);
    const event = await getStore().update(code, (current) => change(current, request, body));
    return json(200, event);
  });
}

export interface Route {
  name: string;
  route: string;
  methods: Array<"GET" | "POST" | "PUT" | "PATCH" | "DELETE">;
  authLevel: "anonymous";
  handler: HttpHandler;
}

export const routes: Route[] = [];
const route = (name: string, options: Omit<Route, "name">) => routes.push({ name, ...options });

/**
 * The address this request came to, so links the MCP tools return lead to
 * the same environment (a PR preview, not production). Unlike invite emails,
 * these links go back only to the caller, so the forwarded host can be trusted
 * for them. Falls back to APP_BASE_URL.
 */
function servedFrom(request: HttpRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0].trim();
  if (forwardedHost) return `${request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? "https"}://${forwardedHost}`;
  const original = request.headers.get("x-ms-original-url");
  if (original) {
    try {
      return new URL(original).origin;
    } catch {
      // fall through
    }
  }
  return baseUrl(request);
}

function baseUrl(request: HttpRequest): string {
  if (process.env.APP_BASE_URL) return process.env.APP_BASE_URL.replace(/\/$/, "");
  const forwardedHost = request.headers.get("x-forwarded-host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return forwardedHost ? `${proto}://${forwardedHost}` : new URL(request.url).origin;
}

route("createEvent", {
  route: "events",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (request, context) => {
    const body = await readBody(request);
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (email && !EMAIL_PATTERN.test(email)) throw new HttpError(400, "Email address is not valid");
    const draft = domain.createEvent(body); // validate before counting
    const network = clientNetwork(request.headers.get("x-forwarded-for"));
    const counter = getCounter();
    await consume(counter, network, limits.createEvent());
    const event = await getStore().create(draft);
    if (email) {
      const link = `${baseUrl(request)}/e/${event.id}`;
      // Email is a convenience: never fail event creation because of it.
      try {
        await consume(counter, network, limits.email());
        await consume(counter, "all", limits.emailGlobal());
        await sendEmail(inviteEmail(email, event.name, link), (m) => context.log(m));
      } catch (e) {
        if (e instanceof RateLimitError) context.warn("Invite email skipped: email rate limit reached");
        else context.warn("Sending the invite email failed", e);
      }
    }
    return json(201, event);
  }),
});

route("getEvent", {
  route: "events/{code}",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (request) => {
    const event = await getStore().get(eventCode(request));
    if (!event) throw new HttpError(404, "Event not found");
    return json(200, event);
  }),
});

/** The most events one status request may ask about (the front page asks about its favorites). */
export const STATUS_MAX_CODES = 50;

/**
 * POST /api/status { codes: [...] } -> { events: [{ code, name, settled }] }
 * Lets the front page show each favorite's current name and whether it is
 * settled, in one request. Codes go in the body, not the URL, so they stay
 * out of request logs. Unknown or malformed codes are simply left out.
 */
route("eventStatus", {
  route: "status",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (request) => {
    const body = await readBody(request);
    if (!Array.isArray(body.codes)) throw new HttpError(400, "codes must be a list of event codes");
    const codes = [...new Set(body.codes.filter((c): c is string => typeof c === "string" && EVENT_CODE_PATTERN.test(c)))];
    if (codes.length > STATUS_MAX_CODES) throw new HttpError(400, `Ask about at most ${STATUS_MAX_CODES} events at a time`);
    if (codes.length === 0) return json(200, { events: [] });
    await consume(getCounter(), clientNetwork(request.headers.get("x-forwarded-for")), limits.status());
    const store = getStore();
    const found = await Promise.all(codes.map((code) => store.get(code)));
    const events = found
      .filter((e): e is MassikassiEvent => e !== undefined)
      .map((e) => ({ code: e.id, name: e.name, settled: isSettled(e, settle(e)) }));
    return json(200, { events });
  }),
});

route("renameEvent", {
  route: "events/{code}",
  methods: ["PATCH"],
  authLevel: "anonymous",
  handler: mutate((event, _req, body) => domain.renameEvent(event, body)),
});

route("addParticipant", {
  route: "events/{code}/participants",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: mutate((event, _req, body) => domain.addParticipant(event, body)),
});

route("changeParticipant", {
  route: "events/{code}/participants/{participantId}",
  methods: ["PATCH", "DELETE"],
  authLevel: "anonymous",
  handler: mutate((event, req, body) =>
    req.method === "DELETE"
      ? domain.removeParticipant(event, req.params.participantId)
      : domain.renameParticipant(event, req.params.participantId, body),
  ),
});

route("addPayment", {
  route: "events/{code}/payments",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: mutate((event, _req, body) => domain.addPayment(event, body)),
});

route("changePayment", {
  route: "events/{code}/payments/{paymentId}",
  methods: ["PUT", "DELETE"],
  authLevel: "anonymous",
  handler: mutate((event, req, body) =>
    req.method === "DELETE"
      ? domain.deletePayment(event, req.params.paymentId, req.query.get("ifModified") ?? undefined)
      : domain.editPayment(event, req.params.paymentId, body),
  ),
});

route("restore", {
  route: "events/{code}/restore",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: mutate((event, _req, body) =>
    body.participant !== undefined ? domain.restoreParticipant(event, body) : domain.restorePayment(event, body),
  ),
});

/**
 * MCP endpoint for AI tools. See mcp.ts. /mcp serves every event (each tool
 * takes the event's link), /mcp/{code} one event. The event code is the key,
 * just like in the event link.
 */
function mcpHandler(general: boolean): HttpHandler {
  return async (request, context) => {
    try {
      const body = request.method === "POST" ? await request.text() : "";
      if (body.length > MAX_BODY_BYTES) return json(413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request is too large" } });
      const res = await handleMcp(
        {
          method: request.method,
          header: (name) => request.headers.get(name),
          body,
          code: general ? undefined : (request.params.code ?? ""),
          appUrl: servedFrom(request),
        },
        getStore(),
      );
      return {
        status: res.status,
        ...(res.body === undefined ? {} : { jsonBody: res.body }),
        headers: { "Cache-Control": "no-store", ...res.headers },
      };
    } catch (e) {
      context.error(e);
      return json(500, { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Something went wrong. Please try again." } });
    }
  };
}

route("mcpGeneral", { route: "mcp", methods: ["POST", "GET", "DELETE"], authLevel: "anonymous", handler: mcpHandler(true) });
route("mcp", { route: "mcp/{code}", methods: ["POST", "GET", "DELETE"], authLevel: "anonymous", handler: mcpHandler(false) });
