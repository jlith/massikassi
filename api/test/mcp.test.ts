import { HttpRequest, InvocationContext } from "@azure/functions";
import { beforeEach, describe, expect, it } from "vitest";
import { divideAmong, settle, type MassikassiEvent } from "../../shared/src/event";
import * as domain from "../src/domain";
import { routes } from "../src/functions";
import { eventCodeFrom, expenseDate, MODERN_VERSION, toolsFor } from "../src/mcp";
import { MemoryEventStore, setStore } from "../src/store";

const mcpRoute = routes.find((r) => r.name === "mcp")!;
const generalRoute = routes.find((r) => r.name === "mcpGeneral")!;
let store: MemoryEventStore;
let event: MassikassiEvent;

/** code null = the general address /api/mcp. */
async function post(code: string | null, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  const request = new HttpRequest({
    url: code === null ? "https://massikassi.example/api/mcp" : `https://massikassi.example/api/mcp/${code}`,
    method,
    params: code === null ? {} : { code },
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: body === undefined ? undefined : { string: typeof body === "string" ? body : JSON.stringify(body) },
  });
  const res = await (code === null ? generalRoute : mcpRoute).handler(request, new InvocationContext({ functionName: "mcp", logHandler: () => {} }));
  return { status: res.status ?? 200, body: (res as { jsonBody?: any }).jsonBody, headers: (res.headers ?? {}) as Record<string, string> };
}

/** A legacy (2025-xx) client: initialize once, then plain requests. */
let nextId = 1;
const legacy = (method: string, params?: unknown, code = event.id) =>
  post(code, { jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) }, { "mcp-protocol-version": "2025-06-18" });

const callTool = async (name: string, args: unknown) => {
  const res = await legacy("tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  return res.body.result as { isError: boolean; content: Array<{ text: string }>; structuredContent: any };
};

/** A modern (2026-07-28) client: version and headers on every request. */
function modern(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return post(
    event.id,
    {
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION, "io.modelcontextprotocol/clientCapabilities": {} } },
    },
    {
      "mcp-protocol-version": MODERN_VERSION,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
      ...headers,
    },
  );
}

const id = (name: string) => event.participants.find((p) => p.name === name)!.id;

beforeEach(async () => {
  store = new MemoryEventStore();
  setStore(store);
  event = await store.create(domain.createEvent({ name: "Cabin trip", creatorName: "Liisa" }));
  for (const name of ["Matti", "Pekka"]) event = await store.update(event.id, (e) => domain.addParticipant(e, { name }));
});

describe("MCP protocol, legacy handshake", () => {
  it("initializes, lists tools and accepts the initialized notification", async () => {
    const init = await post(event.id, {
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe("2025-06-18");
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect(init.body.result.serverInfo.name).toBe("massikassi");
    expect(init.headers["Mcp-Session-Id"]).toBeUndefined();

    const notified = await post(event.id, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(notified.status).toBe(202);
    expect(notified.body).toBeUndefined();

    const list = await legacy("tools/list");
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).toEqual(["get_event", "add_expense", "add_person", "mark_paid"]);
    expect(list.body.result.resultType).toBeUndefined();
  });

  it("offers its newest legacy version to a client asking for an unknown one", async () => {
    const init = await post(event.id, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } });
    expect(init.body.result.protocolVersion).toBe("2025-11-25");
  });

  it("fails to connect with a wrong event code", async () => {
    const res = await post("AAAAAAAAAAAAAAAAAAAAAA", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/Event not found/);
    expect((await post("short", { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(404);
  });

  it("answers ping, unknown methods and bad JSON", async () => {
    expect((await legacy("ping")).body.result).toEqual({});
    expect((await legacy("resources/list")).body.error.code).toBe(-32601);
    expect((await post(event.id, "{not json")).body.error.code).toBe(-32700);
    expect((await post(event.id, [{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
  });

  it("has no GET stream and no sessions to delete", async () => {
    expect((await post(event.id, undefined, {}, "GET")).status).toBe(405);
    expect((await post(event.id, undefined, {}, "DELETE")).status).toBe(405);
  });

  it("refuses browsers from other sites", async () => {
    const res = await post(event.id, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    const same = await post(event.id, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://massikassi.example" });
    expect(same.status).toBe(200);
  });
});

describe("MCP protocol, modern (stateless)", () => {
  it("discovers and calls tools without a handshake", async () => {
    const discover = await modern("server/discover");
    expect(discover.status).toBe(200);
    expect(discover.body.result.supportedVersions).toContain(MODERN_VERSION);
    expect(discover.body.result.resultType).toBe("complete");

    const list = await modern("tools/list");
    expect(list.body.result.resultType).toBe("complete");
    expect(list.body.result.ttlMs).toBeGreaterThan(0);
    expect(list.body.result.tools).toHaveLength(4);

    const call = await modern("tools/call", { name: "get_event", arguments: {} });
    expect(call.body.result.isError).toBe(false);
    expect(call.body.result.structuredContent.people).toEqual(["Liisa", "Matti", "Pekka"]);
    expect(call.body.result._meta["io.modelcontextprotocol/serverInfo"].name).toBe("massikassi");
  });

  it("rejects headers that don't match the body", async () => {
    const res = await modern("tools/call", { name: "get_event", arguments: {} }, { "mcp-name": "add_person" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(-32020);
    const encoded = await modern("tools/call", { name: "get_event", arguments: {} }, { "mcp-name": `=?base64?${Buffer.from("get_event").toString("base64")}?=` });
    expect(encoded.status).toBe(200);
    expect((await modern("tools/list", {}, { "mcp-method": "ping" })).body.error.code).toBe(-32020);
  });

  it("lists its versions for an unsupported one", async () => {
    const res = await post(
      event.id,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } },
      { "mcp-protocol-version": "2099-01-01", "mcp-method": "tools/list" },
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(-32022);
    expect(res.body.error.data.supported).toContain(MODERN_VERSION);
  });

  it("answers an unknown method with 404", async () => {
    const res = await modern("resources/list");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(-32601);
  });
});

describe("MCP tools", () => {
  it("adds an equally split expense with the same dues as the app", async () => {
    const result = await callTool("add_expense", {
      description: "Groceries",
      amount: 10,
      paid_by: ["Matti"],
      shared_by: ["Liisa", "Matti", "Pekka"],
      date: "2026-12-08",
    });
    expect(result.isError).toBe(false);
    const saved = (await store.get(event.id))!;
    const payment = saved.payments[0];
    expect(payment.dues).toEqual(divideAmong(saved.participants, 10, [id("Matti")], [id("Liisa"), id("Matti"), id("Pekka")]));
    expect(payment.created.slice(0, 13)).toBe("2026-12-08T12");
    expect(saved.log?.at(-1)).toMatchObject({ kind: "expenseAdded", description: "Groceries", amount: 10 });
    expect(result.structuredContent.added.sharedBy).toEqual([
      { name: "Liisa", share: 3.34 },
      { name: "Matti", share: 3.33 },
      { name: "Pekka", share: 3.33 },
    ]);
    expect(result.structuredContent.settleUp).toEqual(
      settle(saved).transfers.map((t) => ({ from: t.from, to: t.to, amount: t.amount / 100 })),
    );
  });

  it("adds a custom split by name, with unsigned shares for a refund", async () => {
    const result = await callTool("add_expense", {
      description: "Receipt",
      amount: 42.9,
      paid_by: ["liisa"], // case doesn't matter
      shares: { Matti: 12.5, Pekka: 30.4 },
    });
    expect(result.isError).toBe(false);
    expect(result.structuredContent.added.split).toBe("custom");
    const refund = await callTool("add_expense", { description: "Refund", amount: -5, paid_by: ["Pekka"], shares: { Matti: 2, Liisa: 3 } });
    expect(refund.isError).toBe(false);
    expect(refund.structuredContent.added.sharedBy).toEqual([
      { name: "Liisa", share: -3 },
      { name: "Matti", share: -2 },
    ]);
  });

  it("explains mistakes to the model instead of failing the call", async () => {
    const unknown = await callTool("add_expense", { description: "X", amount: 5, paid_by: ["Anna"], shared_by: ["Matti"] });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toMatch(/"Anna" is not in this event.*Liisa, Matti, Pekka/);
    const sum = await callTool("add_expense", { description: "X", amount: 5, paid_by: ["Matti"], shares: { Liisa: 1 } });
    expect(sum.content[0].text).toBe("The shares must add up to the amount");
    const both = await callTool("add_expense", { description: "X", amount: 5, paid_by: ["Matti"], shares: { Liisa: 5 }, shared_by: ["Liisa"] });
    expect(both.isError).toBe(true);
    const cents = await callTool("add_expense", { description: "X", amount: 5.555, paid_by: ["Matti"], shared_by: ["Liisa"] });
    expect(cents.isError).toBe(true);
    expect((await store.get(event.id))!.payments).toHaveLength(0);
    expect((await legacy("tools/call", { name: "nope", arguments: {} })).body.error.code).toBe(-32602);
  });

  it("adds people, refusing duplicates", async () => {
    const added = await callTool("add_person", { name: "Anna" });
    expect(added.structuredContent.people).toEqual(["Liisa", "Matti", "Pekka", "Anna"]);
    const dup = await callTool("add_person", { name: "Anna" });
    expect(dup.isError).toBe(true);
    expect(dup.content[0].text).toMatch(/already in this event/);
  });

  it("marks the settle-up amount paid, like the app", async () => {
    await callTool("add_expense", { description: "Dinner", amount: 30, paid_by: ["Liisa"], shared_by: ["Liisa", "Matti", "Pekka"] });
    const paid = await callTool("mark_paid", { from: "Matti", to: "Liisa" });
    expect(paid.isError).toBe(false);
    expect(paid.structuredContent.amount).toBe(10);
    const saved = (await store.get(event.id))!;
    expect(saved.payments[1]).toMatchObject({ description: "Matti → Liisa", amount: 10, settlement: true });
    expect(paid.structuredContent.settleUp).toEqual([{ from: "Pekka", to: "Liisa", amount: 10 }]);
    const nothing = await callTool("mark_paid", { from: "Matti", to: "Liisa" });
    expect(nothing.content[0].text).toMatch(/doesn't owe/);
  });

  it("reads the event with balances and expenses", async () => {
    await callTool("add_expense", { description: "Fuel", amount: 60, paid_by: ["Pekka"], shared_by: ["Liisa", "Matti", "Pekka"] });
    const read = await callTool("get_event", {});
    const out = read.structuredContent;
    expect(out.event).toBe("Cabin trip");
    expect(out.link).toBe(`https://massikassi.example/e/${event.id}`);
    expect(out.balances).toEqual([
      { name: "Liisa", balance: -20 },
      { name: "Matti", balance: -20 },
      { name: "Pekka", balance: 40 },
    ]);
    expect(out.expenses[0]).toMatchObject({ description: "Fuel", amount: 60, paidBy: [{ name: "Pekka", amount: 60 }] });
    expect(out.totals).toEqual({ spent: 60, received: 0 });
    expect(JSON.parse(read.content[0].text)).toEqual(out);
  });

  it("is refused when the event is full", async () => {
    const small = new MemoryEventStore(1500);
    setStore(small);
    event = await small.create(domain.createEvent({ name: "Tiny", creatorName: "Liisa" }));
    let last;
    for (let i = 0; i < 20; i++) {
      last = await callTool("add_expense", { description: "Coffee and a long description", amount: 3, paid_by: ["Liisa"], shared_by: ["Liisa"] });
      if (last.isError) break;
    }
    expect(last!.isError).toBe(true);
    expect(last!.content[0].text).toMatch(/full/);
  });
});

describe("tool definitions and dates", () => {
  it("has a deterministic list with valid schemas", () => {
    for (const general of [true, false]) {
      for (const tool of toolsFor(general)) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.name).toMatch(/^[a-z_]+$/);
        expect(tool.inputSchema.properties.event).toBeDefined();
        expect(tool.inputSchema.required.includes("event")).toBe(general);
      }
    }
  });

  it("reads the event from a link, an MCP address or a bare code", () => {
    const code = "AbCdEfGhIjKlMnOpQrStUv";
    expect(eventCodeFrom(code, undefined)).toBe(code);
    expect(eventCodeFrom(` https://kind-sand.azurestaticapps.net/e/${code} `, undefined)).toBe(code);
    expect(eventCodeFrom(`https://x.example/e/${code}?tab=balances`, undefined)).toBe(code);
    expect(eventCodeFrom(`https://x.example/api/mcp/${code}`, undefined)).toBe(code);
    expect(eventCodeFrom(undefined, code)).toBe(code);
    expect(() => eventCodeFrom(undefined, undefined)).toThrow(/event/);
    expect(() => eventCodeFrom("https://x.example/e/short", undefined)).toThrow(/not a MASSIKASSI event link/);
    expect(() => eventCodeFrom(`https://x.example/e/${code}x`, undefined)).toThrow();
  });

  it("stores a bare date at noon UTC and checks it", () => {
    const now = new Date("2026-12-09T08:15:30.250Z");
    expect(expenseDate("2026-12-08", now)).toBe("2026-12-08T12:15:30.250Z");
    expect(expenseDate("2026-12-08T18:00:00+02:00", now)).toBe("2026-12-08T16:00:00.000Z");
    expect(expenseDate(undefined, now)).toBeUndefined();
    expect(() => expenseDate("2026-02-30", now)).toThrow();
    expect(() => expenseDate("yesterday", now)).toThrow();
  });
});

describe("MCP general address (one connector, many events)", () => {
  const general = (method: string, params?: unknown) =>
    post(null, { jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) }, { "mcp-protocol-version": "2025-06-18" });
  const tool = async (name: string, args: unknown) => (await general("tools/call", { name, arguments: args })).body.result;

  it("connects without an event and needs one in every tool", async () => {
    const init = await general("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    expect(init.status).toBe(200);
    expect(init.body.result.instructions).toMatch(/ask/i);
    const list = await general("tools/list");
    expect(list.body.result.tools.every((t: any) => t.inputSchema.required.includes("event"))).toBe(true);
    const missing = await tool("get_event", {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toMatch(/link/);
  });

  it("works with two events through their links", async () => {
    const other = await store.create(domain.createEvent({ name: "Sauna night", creatorName: "Ville" }));
    const link = (code: string) => `https://massikassi.example/e/${code}`;
    const cabin = await tool("get_event", { event: link(event.id) });
    expect(cabin.structuredContent).toMatchObject({ event: "Cabin trip", link: link(event.id) });
    const added = await tool("add_expense", { event: other.id, description: "Beer", amount: 12, paid_by: ["Ville"], shared_by: ["Ville"] });
    expect(added.isError).toBe(false);
    expect((await store.get(other.id))!.payments).toHaveLength(1);
    expect((await store.get(event.id))!.payments).toHaveLength(0);
    expect((await tool("add_person", { event: link(other.id), name: "Anna" })).structuredContent.people).toEqual(["Ville", "Anna"]);
  });

  it("says so when the link leads nowhere", async () => {
    const res = await tool("add_person", { event: "https://massikassi.example/e/AAAAAAAAAAAAAAAAAAAAAA", name: "X" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/no event with that link/);
    expect((await tool("get_event", { event: "AAAAAAAAAAAAAAAAAAAAAA" })).content[0].text).toMatch(/no event with that link/);
  });

  it("lets an event's own address use another event when asked", async () => {
    const other = await store.create(domain.createEvent({ name: "Sauna night", creatorName: "Ville" }));
    expect((await callTool("get_event", {})).structuredContent.event).toBe("Cabin trip");
    expect((await callTool("get_event", { event: other.id })).structuredContent.event).toBe("Sauna night");
  });
});

describe("links returned by the tools", () => {
  it("point to the environment that served the request, not APP_BASE_URL", async () => {
    const saved = process.env.APP_BASE_URL;
    process.env.APP_BASE_URL = "https://production.example";
    try {
      const call = (headers: Record<string, string>) =>
        post(event.id, { jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name: "get_event", arguments: {} } }, headers);
      const preview = await call({ "x-forwarded-host": "app-14.westeurope.example", "x-forwarded-proto": "https" });
      expect(preview.body.result.structuredContent.link).toBe(`https://app-14.westeurope.example/e/${event.id}`);
      const original = await call({ "x-ms-original-url": `https://app-14.westeurope.example/api/mcp/${event.id}` });
      expect(original.body.result.structuredContent.link).toBe(`https://app-14.westeurope.example/e/${event.id}`);
      expect((await call({})).body.result.structuredContent.link).toBe(`https://production.example/e/${event.id}`);
    } finally {
      if (saved === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = saved;
    }
  });
});
