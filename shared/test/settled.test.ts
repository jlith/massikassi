import { describe, expect, it } from "vitest";
import { divideAmong, settle, type MassikassiEvent, type Payment } from "../src/event";
import { isSettled, lastSettlement } from "../../web/src/settled";

const people = [
  { id: "a", name: "Anna" },
  { id: "b", name: "Ben" },
  { id: "c", name: "Clara" },
];

function payment(id: string, amount: number, payer: string, sharers: string[], extra: Partial<Payment> = {}): Payment {
  const when = `2026-12-0${id.length}T12:00:00.000Z`;
  return { id, description: id, amount, created: when, modified: when, dues: divideAmong(people, amount, [payer], sharers), ...extra };
}

function event(payments: Payment[]): MassikassiEvent {
  return { id: "e", name: "Trip", createdBy: "Anna", created: "2026-12-01T00:00:00.000Z", participants: people, payments };
}

const check = (e: MassikassiEvent) => isSettled(e, settle(e));

describe("isSettled", () => {
  it("is false without expenses", () => {
    expect(check(event([]))).toBe(false);
  });

  it("is false while someone owes", () => {
    expect(check(event([payment("x", 30, "a", ["a", "b", "c"])]))).toBe(false);
  });

  it("is true once every debt is marked paid, and false again after a new expense", () => {
    const paid = [
      payment("x", 30, "a", ["a", "b", "c"]),
      payment("bb", 10, "b", ["a"], { settlement: true }),
      payment("ccc", 10, "c", ["a"], { settlement: true }),
    ];
    expect(check(event(paid))).toBe(true);
    expect(lastSettlement(event(paid))).toBe("2026-12-03T12:00:00.000Z");
    expect(check(event([...paid, payment("dddd", 5, "b", ["a", "b"])]))).toBe(false);
  });

  it("is false when the only payments are Mark paid payments", () => {
    const e = event([payment("x", 10, "b", ["a"], { settlement: true }), payment("y", 10, "a", ["b"], { settlement: true })]);
    expect(check(e)).toBe(false);
  });

  it("settles an uneven three-way split once the exact transfers are paid back", () => {
    // 10.00 split three ways leaves a cent; paying the exact transfers back settles it.
    const e = event([payment("x", 10, "a", ["a", "b", "c"])]);
    const transfers = settle(e).transfers;
    const back = transfers.map((t, i) =>
      payment("p".repeat(i + 2), t.amount / 100, people.find((p) => p.name === t.from)!.id, [people.find((p) => p.name === t.to)!.id], {
        settlement: true,
      }),
    );
    expect(check(event([...e.payments, ...back]))).toBe(true);
  });
});
