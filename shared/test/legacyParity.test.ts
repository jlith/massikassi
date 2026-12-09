/**
 * Runs the ORIGINAL legacy JavaScript (legacy/server/db.js and
 * legacy/public/js/utils.js, unmodified) side by side with the TypeScript
 * port on thousands of generated events, and requires identical results.
 */
import Module, { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { dividePayment, resolve, type DueInput } from "../src/costSharing";

// legacy/server/db.js requires "pg" at the top but the functions under test
// never touch the database, so an empty stand-in saves installing a driver.
const originalRequire = Module.prototype.require;
Module.prototype.require = function (this: NodeJS.Module, id: string) {
  return id === "pg" ? {} : originalRequire.call(this, id);
} as typeof originalRequire;

const require = createRequire(import.meta.url);
const legacyDb = require("../../legacy/server/db.js");
const legacyUtils = require("../../legacy/public/js/utils.js");
Module.prototype.require = originalRequire;

// Small deterministic PRNG so failures are reproducible.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["Liisa", "Matti", "jeee", "testuser", "Anna", "Pekka", "42", "7", "Ö", "Bob"];

function randomAmount(rnd: () => number): string {
  const kind = rnd();
  if (kind < 0.3) return String(Math.floor(rnd() * 500) + 1);
  if (kind < 0.6) return (Math.floor(rnd() * 50000) / 100 + 0.01).toFixed(2);
  if (kind < 0.8) return (Math.floor(rnd() * 5000) / 10 + 0.1).toFixed(1);
  return (Math.floor(rnd() * 2000) + 1) / 100 + "";
}

function subset<T>(rnd: () => number, items: T[], minOne: boolean): T[] {
  let picked = items.filter(() => rnd() < 0.5);
  if (minOne && picked.length === 0) picked = [items[Math.floor(rnd() * items.length)]];
  return picked;
}

function randomPayload(rnd: () => number, people: DueInput[]) {
  // Payers first, then sharers: the order the legacy form posted them in.
  const payers = subset(rnd, people, true).map((p) => ({ ...p, payer: true }));
  const sharers = subset(rnd, people, true).map((p) => ({ ...p, payer: false }));
  return { description: "x", amount: randomAmount(rnd), dues: [...payers, ...sharers] };
}

function outcome<T>(fn: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, error: (e as Error).constructor.name };
  }
}

/**
 * The one approved change: amounts are rounded to cents instead of truncated.
 * Giving legacy the amount as (cents + 0.5) / 100 makes its parseInt land on
 * exactly those cents, so everything else is still compared like for like.
 */
function legacyAmount<T extends { amount: string }>(payload: T): T {
  return { ...payload, amount: String((Math.round(Number(payload.amount) * 100) + 0.5) / 100) };
}

/** The legacy per-person sums (same float arithmetic and order), rounded to cents. */
function roundedBalances(payments: Array<{ sharers: Array<{ name: string; amount: number | string }> }>) {
  const sums: Record<string, number> = {};
  for (const due of payments.flatMap((p) => p.sharers)) {
    sums[due.name] = 100 * (due.amount as number) + (sums[due.name] ?? 0);
  }
  return Object.entries(sums).map(([name, value]) => ({ name, balance: Math.round(value) }));
}

describe("legacy parity", () => {
  it("dividePayment matches the legacy implementation", () => {
    const rnd = mulberry32(1);
    for (let i = 0; i < 20000; i++) {
      const count = 1 + Math.floor(rnd() * NAMES.length);
      const people = NAMES.slice(0, count).map((name, idx) => ({ id: String(idx + 1), name, payer: false }));
      const payload = randomPayload(rnd, people);
      expect(dividePayment(payload)).toStrictEqual(legacyDb.dividePayment(legacyAmount(payload)));
    }
  });

  it("resolve matches the legacy implementation (fresh numbers and DB-style strings)", () => {
    const rnd = mulberry32(2);
    for (let i = 0; i < 5000; i++) {
      const count = 1 + Math.floor(rnd() * NAMES.length);
      const offset = Math.floor(rnd() * NAMES.length);
      const names = [...NAMES.slice(offset), ...NAMES.slice(0, offset)].slice(0, count);
      const people = names.map((name, idx) => ({ id: String(idx + 1), name, payer: false }));
      const paymentCount = Math.floor(rnd() * 15);
      const payments = Array.from({ length: paymentCount }, () => {
        const payload = randomPayload(rnd, people);
        return { amount: payload.amount, sharers: legacyDb.dividePayment(legacyAmount(payload)) };
      });
      // What the legacy client got back from Postgres numeric(10,2) columns.
      const fromDb = payments.map((p) => ({
        amount: Number(p.amount).toFixed(2),
        sharers: p.sharers.map((d: { name: string; amount: number }) => ({ name: d.name, amount: d.amount.toFixed(2) })),
      }));

      for (const input of [payments, fromDb]) {
        const legacy = outcome(() => legacyUtils.resolve(structuredClone(input)));
        const ported = outcome(() => resolve(structuredClone(input)));
        if (legacy.ok && ported.ok) {
          const { transfers, balance, ...rest } = ported.value;
          const { balance: legacyBalance, ...legacyRest } = legacy.value;
          expect(rest).toStrictEqual(legacyRest);
          // Approved change 2026-12-09: balances are rounded, not truncated.
          // Same people in the same order; each value is the rounded sum.
          expect(balance.map((b) => b.name)).toStrictEqual(legacyBalance.map((b: { name: string }) => b.name));
          expect(balance).toStrictEqual(roundedBalances(input));
          expect(transfers.map((t) => `${t.from} owes ${t.amount / 100} to ${t.to}`)).toStrictEqual(rest.resolved);
        } else {
          expect(ported).toStrictEqual(legacy);
        }
      }
    }
  });
});
