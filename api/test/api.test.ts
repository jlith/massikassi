import { HttpRequest, InvocationContext } from "@azure/functions";
import { beforeEach, describe, expect, it } from "vitest";
import { settle, type MassikassiEvent } from "../../shared/src/event";
import { routes } from "../src/functions";
import { MemoryCounter } from "../src/rateLimit";
import { MemoryEventStore, setCounter, setStore } from "../src/store";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Finds the function whose route template matches, like the Functions host does. */
async function call(method: Method, path: string, body?: unknown, headers: Record<string, string> = {}) {
  for (const r of routes) {
    if (!r.methods.includes(method)) continue;
    const names: string[] = [];
    const pattern = new RegExp(
      "^" + r.route.replace(/\{(\w+)\}/g, (_m, name) => (names.push(name), "([^/]+)")) + "$",
    );
    const match = path.split("?")[0].match(pattern);
    if (!match) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, match[i + 1]]));
    const request = new HttpRequest({
      url: `http://localhost/api/${path}`,
      method,
      params,
      headers,
      body: body === undefined ? undefined : { string: JSON.stringify(body) },
    });
    const res = await r.handler(request, new InvocationContext({ functionName: r.name, logHandler: () => {} }));
    return {
      status: res.status ?? 200,
      body: (res as { jsonBody?: unknown }).jsonBody as any,
      headers: (res as { headers?: Record<string, string> }).headers ?? {},
    };
  }
  throw new Error(`no route for ${method} ${path}`);
}

let event: MassikassiEvent;
const id = (name: string) => event.participants.find((p) => p.name === name)!.id;

beforeEach(async () => {
  setStore(new MemoryEventStore());
  setCounter(new MemoryCounter());
  const created = await call("POST", "events", { name: "Cabin trip", creatorName: "Liisa" });
  expect(created.status).toBe(201);
  event = created.body;
  for (const name of ["Matti", "Pekka"]) {
    event = (await call("POST", `events/${event.id}/participants`, { name })).body;
  }
});

describe("rate limits", () => {
  it("limits new events per IP per hour", async () => {
    const create = (ip: string) => call("POST", "events", { name: "E", creatorName: "A" }, { "x-forwarded-for": ip });
    // beforeEach already created one event from the "unknown" network
    for (let i = 0; i < 10; i++) expect((await create("203.0.113.7:51234")).status).toBe(201);
    const limited = await create("203.0.113.7:40000");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["Retry-After"])).toBeGreaterThan(0);
    expect((await create("198.51.100.1")).status).toBe(201);
  });

  it("does not count invalid requests", async () => {
    for (let i = 0; i < 15; i++) {
      expect((await call("POST", "events", { name: "" }, { "x-forwarded-for": "192.0.2.1" })).status).toBe(400);
    }
    expect((await call("POST", "events", { name: "E", creatorName: "A" }, { "x-forwarded-for": "192.0.2.1" })).status).toBe(201);
  });

  it("still creates the event when the email limit is reached", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await call("POST", "events", { name: "E", creatorName: "A", email: "a@example.com" }, { "x-forwarded-for": "192.0.2.9" });
      expect(res.status).toBe(201);
    }
  });
});

describe("events API", () => {
  it("creates events with long random codes", async () => {
    expect(event.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(event.createdBy).toBe("Liisa");
    expect(event.participants.map((p) => p.name)).toEqual(["Liisa", "Matti", "Pekka"]);
    const again = await call("POST", "events", { name: "Other", creatorName: "X" });
    expect(again.body.id).not.toBe(event.id);
  });

  it("returns 404 for unknown and malformed codes", async () => {
    expect((await call("GET", "events/short")).status).toBe(404);
    expect((await call("GET", "events/AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
  });

  it("adds, edits and deletes payments, dividing them with the legacy algorithm", async () => {
    let res = await call("POST", `events/${event.id}/payments`, {
      description: "Groceries",
      amount: "100",
      payerIds: [id("Liisa")],
      sharerIds: [id("Liisa"), id("Matti"), id("Pekka")],
    });
    expect(res.status).toBe(200);
    event = res.body;
    const payment = event.payments[0];
    expect(payment.dues.map((d) => d.amount)).toEqual([-33.34, -33.33, -33.33, 100]);
    expect(settle(event).resolved).toEqual(["Matti owes 33.33 to Liisa", "Pekka owes 33.33 to Liisa"]);

    res = await call("PUT", `events/${event.id}/payments/${payment.id}`, {
      description: "Groceries",
      amount: "60,00",
      payerIds: [id("Matti")],
      sharerIds: [id("Liisa"), id("Matti")],
    });
    event = res.body;
    expect(event.payments).toHaveLength(1);
    expect(event.payments[0].created).toBe(payment.created);
    expect(settle(event).resolved).toEqual(["Liisa owes 30 to Matti"]);

    res = await call("DELETE", `events/${event.id}/payments/${payment.id}`);
    expect(res.body.payments).toEqual([]);
  });

  it("stores custom shares exactly as given", async () => {
    const pay = (body: object) => call("POST", `events/${event.id}/payments`, body);
    const base = { description: "Dinner", amount: "100", payerIds: [id("Liisa")] };
    const res = await pay({ ...base, shares: { [id("Liisa")]: "50", [id("Matti")]: "30,5", [id("Pekka")]: "19.50" } });
    expect(res.status).toBe(200);
    event = res.body;
    expect(event.payments[0].split).toBe("custom");
    expect(event.payments[0].dues.map((d) => d.amount)).toEqual([-50, -30.5, -19.5, 100]);
    expect(settle(event).resolved).toEqual(["Matti owes 30.5 to Liisa", "Pekka owes 19.5 to Liisa"]);

    // Zero shares are left out of the payment.
    const zero = await pay({ ...base, shares: { [id("Liisa")]: "0", [id("Matti")]: "100" } });
    expect(zero.body.payments[1].dues.map((d: { amount: number }) => d.amount)).toEqual([-100, 100]);

    expect((await pay({ ...base, shares: { [id("Matti")]: "99.99" } })).status).toBe(400);
    expect((await pay({ ...base, shares: { [id("Matti")]: "100.01" } })).status).toBe(400);
    expect((await pay({ ...base, shares: { [id("Matti")]: "0" } })).status).toBe(400);
    expect((await pay({ ...base, shares: { [id("Matti")]: "-5", [id("Pekka")]: "105" } })).status).toBe(400);
    expect((await pay({ ...base, shares: { nope: "100" } })).status).toBe(400);
  });

  it("takes negative amounts, like a loan from the group", async () => {
    const pay = (body: object) => call("POST", `events/${event.id}/payments`, body);
    const base = { description: "Loan", payerIds: [id("Liisa")] };
    let res = await pay({ ...base, amount: "\u221210", sharerIds: [id("Liisa"), id("Matti"), id("Pekka")] });
    expect(res.status).toBe(200);
    expect(res.body.payments.at(-1).amount).toBe(-10);
    expect(res.body.payments.at(-1).dues.map((d: { amount: number }) => d.amount)).toEqual([3.34, 3.33, 3.33, -10]);

    res = await pay({ ...base, amount: "-10", shares: { [id("Matti")]: "-7,5", [id("Pekka")]: "-2.5" } });
    expect(res.status).toBe(200);
    expect(res.body.payments.at(-1).dues.map((d: { amount: number }) => d.amount)).toEqual([7.5, 2.5, -10]);

    // Shares must go the same way as the amount.
    expect((await pay({ ...base, amount: "-10", shares: { [id("Matti")]: "10" } })).status).toBe(400);
    expect((await pay({ ...base, amount: "-10", shares: { [id("Matti")]: "-15", [id("Pekka")]: "5" } })).status).toBe(400);
  });

  it("validates input", async () => {
    const pay = (body: object) => call("POST", `events/${event.id}/payments`, body);
    const ok = { description: "x", amount: "10", payerIds: [id("Liisa")], sharerIds: [id("Matti")] };
    expect((await pay({ ...ok, amount: "-0" })).status).toBe(400);
    expect((await pay({ ...ok, amount: "--1" })).status).toBe(400);
    expect((await pay({ ...ok, amount: "-100000000" })).status).toBe(400);
    expect((await pay({ ...ok, amount: "1.234" })).status).toBe(400);
    expect((await pay({ ...ok, amount: "abc" })).status).toBe(400);
    expect((await pay({ ...ok, payerIds: [] })).status).toBe(400);
    expect((await pay({ ...ok, sharerIds: ["nope"] })).status).toBe(400);
    expect((await pay({ ...ok, description: " " })).status).toBe(400);
    expect((await pay({ ...ok, amount: "0" })).status).toBe(400);
    expect((await pay({ ...ok, amount: "1,234.50" })).status).toBe(400);
    expect((await pay(ok)).status).toBe(200);
    for (const [typed, stored] of [["12,5", 12.5], ["1 234,50", 1234.5], ["1\u00a0234.5", 1234.5], [7, 7]] as const) {
      const res = await pay({ ...ok, amount: typed });
      expect(res.body.payments.at(-1).amount).toBe(stored);
    }

    expect((await call("POST", `events/${event.id}/participants`, { name: "Matti" })).status).toBe(409);
    expect((await call("POST", `events/${event.id}/participants`, { name: "constructor" })).status).toBe(400);
    expect((await call("POST", `events/${event.id}/participants`, { name: "x".repeat(21) })).status).toBe(400);
    expect((await call("POST", "events", { name: "x", creatorName: "y", email: "bad" })).status).toBe(400);
  });

  it("only removes people who are in no payment", async () => {
    event = (
      await call("POST", `events/${event.id}/payments`, {
        description: "x",
        amount: "10",
        payerIds: [id("Liisa")],
        sharerIds: [id("Matti")],
      })
    ).body;
    expect((await call("DELETE", `events/${event.id}/participants/${id("Matti")}`)).status).toBe(409);
    // Liisa only paid and Matti only shared: both count as linked.
    expect((await call("DELETE", `events/${event.id}/participants/${id("Liisa")}`)).status).toBe(409);
    const res = await call("DELETE", `events/${event.id}/participants/${id("Pekka")}`);
    expect(res.body.participants.map((p: { name: string }) => p.name)).toEqual(["Liisa", "Matti"]);
    expect((await call("DELETE", `events/${event.id}/participants/nope`)).status).toBe(404);
  });

  it("keeps at least one person in an event", async () => {
    for (const name of ["Matti", "Pekka"]) await call("DELETE", `events/${event.id}/participants/${id(name)}`);
    expect((await call("DELETE", `events/${event.id}/participants/${id("Liisa")}`)).status).toBe(409);
  });

  it("caps an event at 50 people", async () => {
    for (let i = 4; i <= 50; i++) {
      expect((await call("POST", `events/${event.id}/participants`, { name: `P${i}` })).status).toBe(200);
    }
    const res = await call("POST", `events/${event.id}/participants`, { name: "One too many" });
    expect(res.status).toBe(400);
  });

  it("says the event is full instead of failing when the document would be too big", async () => {
    setStore(new MemoryEventStore(4000));
    event = (await call("POST", "events", { name: "Small", creatorName: "A" })).body;
    const body = { description: "x".repeat(100), amount: "10", payerIds: [event.participants[0].id], sharerIds: [event.participants[0].id] };
    let res;
    do res = await call("POST", `events/${event.id}/payments`, body);
    while (res.status === 200);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/event is full/);
    // Deleting an expense still works, so the event isn't stuck.
    const current = (await call("GET", `events/${event.id}`)).body;
    expect((await call("DELETE", `events/${event.id}/payments/${current.payments[0].id}`)).status).toBe(200);
  });

  it("renames the event and people", async () => {
    event = (await call("PATCH", `events/${event.id}`, { name: "Lapland" })).body;
    expect(event.name).toBe("Lapland");
    event = (await call("PATCH", `events/${event.id}/participants/${id("Pekka")}`, { name: "Pete" })).body;
    expect(event.participants.map((p) => p.name)).toEqual(["Liisa", "Matti", "Pete"]);
  });
});

describe("change history", () => {
  const pay = (extra: Record<string, unknown> = {}) => ({
    description: "Groceries",
    amount: "30",
    payerIds: [id("Liisa")],
    sharerIds: [id("Liisa"), id("Matti"), id("Pekka")],
    ...extra,
  });

  it("records what changed and when, newest last", async () => {
    let res = await call("POST", `events/${event.id}/payments`, pay());
    const payment = res.body.payments[0];
    res = await call("PUT", `events/${event.id}/payments/${payment.id}`, pay({ description: "Food", amount: "45" }));
    res = await call("DELETE", `events/${event.id}/payments/${payment.id}`);
    res = await call("PATCH", `events/${event.id}`, { name: "Cabin weekend" });
    const log = res.body.log;
    expect(log.map((e: { kind: string }) => e.kind)).toEqual([
      "personAdded",
      "personAdded",
      "expenseAdded",
      "expenseEdited",
      "expenseDeleted",
      "eventRenamed",
    ]);
    expect(log[3]).toMatchObject({
      description: "Food",
      amount: 45,
      changed: ["description", "amount"],
      fromDescription: "Groceries",
      fromAmount: 30,
    });
    expect(log[5]).toMatchObject({ from: "Cabin trip", to: "Cabin weekend" });
    expect(Date.parse(log[0].at)).not.toBeNaN();
  });

  it("notes a change of people and skips edits that change nothing", async () => {
    const payment = (await call("POST", `events/${event.id}/payments`, pay())).body.payments[0];
    let res = await call("PUT", `events/${event.id}/payments/${payment.id}`, pay({ created: payment.created }));
    expect(res.body.log.at(-1).kind).toBe("expenseAdded");
    res = await call("PUT", `events/${event.id}/payments/${payment.id}`, pay({ sharerIds: [id("Matti")] }));
    expect(res.body.log.at(-1)).toMatchObject({ kind: "expenseEdited", changed: ["people"] });
  });

  it("keeps only the newest 100 entries", async () => {
    for (let i = 0; i < 60; i++) {
      await call("PATCH", `events/${event.id}`, { name: `Name ${i} a` });
      event = (await call("PATCH", `events/${event.id}`, { name: `Name ${i} b` })).body;
    }
    expect(event.log).toHaveLength(100);
    expect(event.log!.at(-1)).toMatchObject({ to: "Name 59 b" });
  });
});

describe("edits made at the same time", () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    description: "Groceries",
    amount: "30",
    payerIds: [id("Liisa")],
    sharerIds: [id("Liisa"), id("Matti")],
    ...extra,
  });

  it("refuses to overwrite an expense someone else saved after it was opened", async () => {
    const opened = (await call("POST", `events/${event.id}/payments`, body())).body.payments[0];
    const first = await call("PUT", `events/${event.id}/payments/${opened.id}`, body({ amount: "40", ifModified: opened.modified }));
    expect(first.status).toBe(200);
    const second = await call("PUT", `events/${event.id}/payments/${opened.id}`, body({ amount: "50", ifModified: opened.modified }));
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/someone else changed/i);
    const del = await call("DELETE", `events/${event.id}/payments/${opened.id}?ifModified=${encodeURIComponent(opened.modified)}`);
    expect(del.status).toBe(409);
    const current = first.body.payments[0];
    expect((await call("DELETE", `events/${event.id}/payments/${opened.id}?ifModified=${encodeURIComponent(current.modified)}`)).status).toBe(200);
  });

  it("says when the expense was deleted in the meantime", async () => {
    const opened = (await call("POST", `events/${event.id}/payments`, body())).body.payments[0];
    await call("DELETE", `events/${event.id}/payments/${opened.id}`);
    const res = await call("PUT", `events/${event.id}/payments/${opened.id}`, body({ ifModified: opened.modified }));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/deleted/);
  });
});

describe("undo", () => {
  it("puts a deleted expense back exactly as it was", async () => {
    const added = await call("POST", `events/${event.id}/payments`, {
      description: "Groceries",
      amount: "10",
      payerIds: [id("Liisa")],
      shares: { [id("Matti")]: "7", [id("Pekka")]: "3" },
    });
    const payment = added.body.payments[0];
    const before = settle(added.body);
    await call("DELETE", `events/${event.id}/payments/${payment.id}`);
    const restored = await call("POST", `events/${event.id}/restore`, { payment });
    expect(restored.status).toBe(200);
    expect(restored.body.payments[0]).toMatchObject({ id: payment.id, dues: payment.dues, created: payment.created, split: "custom" });
    expect(settle(restored.body)).toEqual(before);
    expect(restored.body.log.at(-1)).toMatchObject({ kind: "expenseRestored", description: "Groceries" });
    // A second tap on Undo changes nothing.
    const again = await call("POST", `events/${event.id}/restore`, { payment });
    expect(again.body.payments).toHaveLength(1);
  });

  it("refuses dues that don't add up", async () => {
    const payment = {
      id: "00000000-0000-4000-8000-000000000000",
      description: "Fake",
      amount: 10,
      created: new Date().toISOString(),
      dues: [
        { participantId: id("Liisa"), payer: true, amount: 10 },
        { participantId: id("Matti"), payer: false, amount: -1 },
      ],
    };
    expect((await call("POST", `events/${event.id}/restore`, { payment })).status).toBe(400);
  });

  it("puts a removed person back with the same id", async () => {
    const matti = event.participants.find((p) => p.name === "Matti")!;
    await call("DELETE", `events/${event.id}/participants/${matti.id}`);
    const res = await call("POST", `events/${event.id}/restore`, { participant: matti });
    expect(res.status).toBe(200);
    expect(res.body.participants.find((p: { id: string }) => p.id === matti.id)?.name).toBe("Matti");
  });
});

describe("mark paid", () => {
  it("records a settle-up payment that clears the debt and comes back when deleted", async () => {
    let res = await call("POST", `events/${event.id}/payments`, {
      description: "Dinner",
      amount: "30",
      payerIds: [id("Liisa")],
      sharerIds: [id("Liisa"), id("Matti"), id("Pekka")],
    });
    const owed = settle(res.body).transfers.find((t) => t.from === "Matti")!;
    expect(owed).toMatchObject({ to: "Liisa", amount: 1000 });
    res = await call("POST", `events/${event.id}/payments`, {
      description: "Matti → Liisa",
      amount: "10",
      payerIds: [id("Matti")],
      sharerIds: [id("Liisa")],
      settlement: true,
    });
    expect(res.status).toBe(200);
    const payment = res.body.payments.find((p: { settlement?: boolean }) => p.settlement);
    expect(payment.dues).toEqual([
      { participantId: id("Liisa"), payer: false, amount: -10 },
      { participantId: id("Matti"), payer: true, amount: 10 },
    ]);
    expect(settle(res.body).transfers.find((t) => t.from === "Matti")).toBeUndefined();
    res = await call("DELETE", `events/${event.id}/payments/${payment.id}`);
    expect(settle(res.body).transfers.find((t) => t.from === "Matti")).toMatchObject({ amount: 1000 });
  });

  it("only goes from one person to one other person", async () => {
    const bad = (extra: Record<string, unknown>) =>
      call("POST", `events/${event.id}/payments`, {
        description: "x",
        amount: "10",
        payerIds: [id("Matti")],
        sharerIds: [id("Liisa")],
        settlement: true,
        ...extra,
      });
    expect((await bad({ sharerIds: [id("Liisa"), id("Pekka")] })).status).toBe(400);
    expect((await bad({ sharerIds: [id("Matti")] })).status).toBe(400);
    expect((await bad({ amount: "-10" })).status).toBe(400);
  });

  it("stops being a settlement when edited as an ordinary expense", async () => {
    let res = await call("POST", `events/${event.id}/payments`, {
      description: "x",
      amount: "10",
      payerIds: [id("Matti")],
      sharerIds: [id("Liisa")],
      settlement: true,
    });
    const payment = res.body.payments[0];
    res = await call("PUT", `events/${event.id}/payments/${payment.id}`, {
      description: "Taxi",
      amount: "10",
      payerIds: [id("Matti")],
      sharerIds: [id("Liisa"), id("Matti")],
    });
    expect(res.body.payments[0].settlement).toBeUndefined();
  });
});

describe("event status for the front page", () => {
  it("returns name and settled for known events and skips unknown or malformed codes", async () => {
    const other = (await call("POST", "events", { name: "Other", creatorName: "Anna" })).body as MassikassiEvent;
    const res = await call("POST", "status", { codes: [event.id, other.id, "A".repeat(22), "bad", 7, event.id] });
    expect(res.status).toBe(200);
    expect(res.body.events).toEqual([
      { code: event.id, name: "Cabin trip", settled: false },
      { code: other.id, name: "Other", settled: false },
    ]);
  });

  it("reports settled once every debt is marked paid", async () => {
    const all = event.participants.map((p) => p.id);
    event = (await call("POST", `events/${event.id}/payments`, { description: "Food", amount: "30", payerIds: [id("Liisa")], sharerIds: all })).body;
    let status = (await call("POST", "status", { codes: [event.id] })).body.events[0];
    expect(status.settled).toBe(false);
    for (const t of settle(event).transfers) {
      event = (
        await call("POST", `events/${event.id}/payments`, {
          description: "Paid back",
          amount: String(t.amount / 100),
          payerIds: [id(t.from)],
          sharerIds: [id(t.to)],
          settlement: true,
        })
      ).body;
    }
    status = (await call("POST", "status", { codes: [event.id] })).body.events[0];
    expect(status.settled).toBe(true);
  });

  it("refuses too many codes and is rate limited per network", async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => String(i).padStart(22, "A"));
    expect((await call("POST", "status", { codes: tooMany })).status).toBe(400);
    expect((await call("POST", "status", {})).status).toBe(400);
    const ask = () => call("POST", "status", { codes: [event.id] }, { "x-forwarded-for": "203.0.113.9" });
    for (let i = 0; i < 120; i++) expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });
});
