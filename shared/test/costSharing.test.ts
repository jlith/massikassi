/**
 * Pins the behaviour of the cost-sharing algorithms with concrete examples.
 * If one of these fails, the results users see have changed: get the product
 * owner's approval before updating the expected values.
 */
import { describe, expect, it } from "vitest";
import { dividePayment, isReservedName, resolve, type DueInput } from "../src/costSharing";

const payer = (name: string): DueInput => ({ id: name, name, payer: true });
const sharer = (name: string): DueInput => ({ id: name, name, payer: false });
const amounts = (dues: { name: string; payer: boolean; amount: number }[]) =>
  dues.map((d) => [d.name, d.payer ? "paid" : "shares", d.amount]);

function event(...payments: Array<[string, string[], string[]]>) {
  return payments.map(([amount, payers, sharers]) => ({
    amount,
    sharers: dividePayment({ amount, dues: [...payers.map(payer), ...sharers.map(sharer)] }),
  }));
}

describe("dividePayment", () => {
  // The five cases from the legacy mocha suite (legacy/test/test.db.js).
  it("one payer, three sharers, 100", () => {
    const dues = dividePayment({ amount: "100", dues: [payer("testuser"), sharer("jeee"), sharer("Liisa"), sharer("Matti")] });
    expect(amounts(dues)).toEqual([
      ["jeee", "shares", -33.34],
      ["Liisa", "shares", -33.33],
      ["Matti", "shares", -33.33],
      ["testuser", "paid", 100],
    ]);
  });

  it("one payer, two sharers, 100", () => {
    const dues = dividePayment({ amount: "100", dues: [payer("testuser"), sharer("jeee"), sharer("Liisa")] });
    expect(amounts(dues)).toEqual([
      ["jeee", "shares", -50],
      ["Liisa", "shares", -50],
      ["testuser", "paid", 100],
    ]);
  });

  it("two payers, one sharer, 100", () => {
    const dues = dividePayment({ amount: "100", dues: [payer("testuser"), payer("jeee"), sharer("Liisa")] });
    expect(amounts(dues)).toEqual([
      ["Liisa", "shares", -100],
      ["testuser", "paid", 50],
      ["jeee", "paid", 50],
    ]);
    const result = resolve([{ amount: "100", sharers: dues }]);
    expect(result.total).toBe(100);
    expect(result.balance).toEqual([
      { name: "Liisa", balance: -10000 },
      { name: "testuser", balance: 5000 },
      { name: "jeee", balance: 5000 },
    ]);
  });

  it("deals leftover cents to the first people in list order", () => {
    const dues = dividePayment({ amount: "0.05", dues: [payer("A"), payer("B"), sharer("C"), sharer("D"), sharer("E")] });
    expect(amounts(dues)).toEqual([
      ["C", "shares", -0.02],
      ["D", "shares", -0.02],
      ["E", "shares", -0.01],
      ["A", "paid", 0.03],
      ["B", "paid", 0.02],
    ]);
  });

  it("a payer can also be a sharer", () => {
    const dues = dividePayment({ amount: 30, dues: [payer("A"), sharer("A"), sharer("B"), sharer("C")] });
    expect(amounts(dues)).toEqual([
      ["A", "shares", -10],
      ["B", "shares", -10],
      ["C", "shares", -10],
      ["A", "paid", 30],
    ]);
  });

  // Legacy quirk, pinned on purpose: parseInt(amount * 100) truncates
  // floating point results, so some amounts lose a cent before division.
  it("legacy quirk: 19.99 is divided as 19.98", () => {
    const dues = dividePayment({ amount: "19.99", dues: [payer("A"), sharer("B")] });
    expect(amounts(dues)).toEqual([
      ["B", "shares", -19.98],
      ["A", "paid", 19.98],
    ]);
    expect(resolve([{ amount: "19.99", sharers: dues }]).total).toBe(19.99);
  });

  it("legacy quirk: 16.67 is divided as 16.67 (no truncation for this one)", () => {
    const dues = dividePayment({ amount: "16.67", dues: [payer("A"), sharer("B")] });
    expect(dues[0].amount).toBe(-16.67);
  });

  it("returns -0 for a sharer whose share is zero cents", () => {
    const dues = dividePayment({ amount: "0.01", dues: [payer("A"), sharer("B"), sharer("C")] });
    expect(Object.is(dues[1].amount, -0)).toBe(true);
  });
});

describe("resolve", () => {
  it("settles a simple three-way split", () => {
    const result = resolve(event(["100", ["A"], ["A", "B", "C"]]));
    expect(result.balance).toEqual([
      { name: "A", balance: 6666 },
      { name: "B", balance: -3333 },
      { name: "C", balance: -3333 },
    ]);
    expect(result.resolved).toEqual(["B owes 33.33 to A", "C owes 33.33 to A"]);
    expect(result.transfers).toEqual([
      { from: "B", to: "A", amount: 3333 },
      { from: "C", to: "A", amount: 3333 },
    ]);
    expect(result.total).toBe(100);
  });

  it("splits one debt over several creditors, biggest first", () => {
    const result = resolve(event(["90", ["A"], ["C"]], ["30", ["B"], ["C"]], ["20", ["C"], ["D"]]));
    expect(result.resolved).toEqual(["C owes 90 to A", "C owes 10 to B", "D owes 20 to B"]);
    expect(result.total).toBe(140);
  });

  it("people who are even get no lines", () => {
    const result = resolve(event(["10", ["A"], ["B"]], ["10", ["B"], ["A"]]));
    expect(result.resolved).toEqual([]);
    expect(result.balance).toEqual([
      { name: "B", balance: 0 },
      { name: "A", balance: 0 },
    ]);
  });

  it("no payments means nothing to settle", () => {
    expect(resolve([])).toEqual({ balance: [], resolved: [], transfers: [], total: 0 });
  });

  it("lists integer-like names first in the balance (plain object key order)", () => {
    const result = resolve(event(["10", ["Zed"], ["42"]]));
    expect(result.balance.map((b) => b.name)).toEqual(["42", "Zed"]);
  });

  it("accepts DB-style string amounts", () => {
    const result = resolve([{ amount: "100.00", sharers: [{ name: "A", amount: "100.00" }, { name: "B", amount: "-100.00" }] }]);
    expect(result.resolved).toEqual(["B owes 100 to A"]);
  });
});

describe("isReservedName", () => {
  it("flags names that would clash with Object.prototype", () => {
    expect(isReservedName("constructor")).toBe(true);
    expect(isReservedName("__proto__")).toBe(true);
    expect(isReservedName("toString")).toBe(true);
    expect(isReservedName("Liisa")).toBe(false);
  });
});
