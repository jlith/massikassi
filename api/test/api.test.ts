import { HttpRequest, InvocationContext } from "@azure/functions";
import { beforeEach, describe, expect, it } from "vitest";
import { settle, type MassikassiEvent } from "../../shared/src/event";
import { routes } from "../src/functions";
import { MemoryEventStore, setStore } from "../src/store";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Finds the function whose route template matches, like the Functions host does. */
async function call(method: Method, path: string, body?: unknown) {
  for (const r of routes) {
    if (!r.methods.includes(method)) continue;
    const names: string[] = [];
    const pattern = new RegExp(
      "^" + r.route.replace(/\{(\w+)\}/g, (_m, name) => (names.push(name), "([^/]+)")) + "$",
    );
    const match = path.match(pattern);
    if (!match) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, match[i + 1]]));
    const request = new HttpRequest({
      url: `http://localhost/api/${path}`,
      method,
      params,
      body: body === undefined ? undefined : { string: JSON.stringify(body) },
    });
    const res = await r.handler(request, new InvocationContext({ functionName: r.name, logHandler: () => {} }));
    return { status: res.status ?? 200, body: (res as { jsonBody?: unknown }).jsonBody as any };
  }
  throw new Error(`no route for ${method} ${path}`);
}

let event: MassikassiEvent;
const id = (name: string) => event.participants.find((p) => p.name === name)!.id;

beforeEach(async () => {
  setStore(new MemoryEventStore());
  const created = await call("POST", "events", { name: "Cabin trip", creatorName: "Liisa" });
  expect(created.status).toBe(201);
  event = created.body;
  for (const name of ["Matti", "Pekka"]) {
    event = (await call("POST", `events/${event.id}/participants`, { name })).body;
  }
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

  it("validates input", async () => {
    const pay = (body: object) => call("POST", `events/${event.id}/payments`, body);
    const ok = { description: "x", amount: "10", payerIds: [id("Liisa")], sharerIds: [id("Matti")] };
    expect((await pay({ ...ok, amount: "-1" })).status).toBe(400);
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

  it("renames the event and people", async () => {
    event = (await call("PATCH", `events/${event.id}`, { name: "Lapland" })).body;
    expect(event.name).toBe("Lapland");
    event = (await call("PATCH", `events/${event.id}/participants/${id("Pekka")}`, { name: "Pete" })).body;
    expect(event.participants.map((p) => p.name)).toEqual(["Liisa", "Matti", "Pete"]);
  });
});
