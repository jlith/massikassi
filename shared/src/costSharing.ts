/**
 * Cost-sharing algorithms, ported from the legacy massikassi app.
 *
 *   dividePayment  <- legacy/server/db.js     (divideFairly + dividePayment)
 *   resolve        <- legacy/public/js/utils.js (resolve)
 *
 * IMPORTANT: these are deliberately line-by-line ports. They have been
 * fine-tuned and their results must not change without the product owner's
 * explicit approval. That includes the floating point arithmetic, the
 * truncation with parseInt, the order in which leftover cents are dealt and
 * the order of the "who owes whom" lines. shared/test/legacyParity.test.ts
 * runs the original JavaScript side by side with this module to prove it.
 *
 * Approved changes from the legacy behaviour:
 *  - 2026-12-08: the amount is converted to cents with Math.round instead of
 *    parseInt (truncation), so 19.99 is divided as 1999 cents, not 1998.
 *  - 2026-12-09: per-person balances are rounded to whole cents with
 *    Math.round instead of parseInt, so they always match the settlement.
 *
 * Behaviour pinned on purpose (see shared/test/costSharing.test.ts):
 *  - Leftover cents go to the first participants in list order.
 */

/** A participant's role in one payment, before the amount is divided. */
export interface DueInput {
  id: string;
  name: string;
  /** true = paid (part of) the bill, false = shares the cost. */
  payer: boolean;
}

/** A divided due. amount is in currency units (e.g. euros), positive for payers, negative for sharers. */
export interface Due extends DueInput {
  amount: number;
}

/** Shape the settlement needs: the payment total and its divided dues. */
export interface ResolvablePayment {
  amount: number | string;
  sharers: ReadonlyArray<{ name: string; amount: number | string }>;
}

export interface Balance {
  name: string;
  /** In cents. Positive = is owed money, negative = owes money. */
  balance: number;
}

export interface Transfer {
  from: string;
  to: string;
  /** In cents. */
  amount: number;
}

export interface Resolution {
  balance: Balance[];
  /** The legacy "X owes 1.5 to Y" lines, kept verbatim for parity. */
  resolved: string[];
  /** The same settlement as structured data, in the same order as `resolved`. */
  transfers: Transfer[];
  /** Total money spent, in currency units. */
  total: number;
}

function divideFairly(dues: DueInput[], amount: number): Due[] {
  // Approved 2026-12-09: a negative amount is split like its positive
  // counterpart, then every share changes sign (-10 / 3 = -3.34, -3.33, -3.33).
  if (amount < 0) {
    return divideFairly(dues, -amount).map((due) => ({ ...due, amount: -due.amount }));
  }
  const times = dues.length;
  let dividedAmount = amount / times;
  let leftover = amount % times;
  dividedAmount = Math.floor(dividedAmount);
  let pennies = 0;
  return dues.map((due) => {
    if (leftover > 0) {
      pennies = 1;
      leftover--;
    } else {
      pennies = 0;
    }
    const scaledAmount = dividedAmount + pennies;
    if (due.payer) {
      return { id: due.id, name: due.name, payer: due.payer, amount: scaledAmount / 100 };
    } else {
      return { id: due.id, name: due.name, payer: due.payer, amount: -(scaledAmount / 100) };
    }
  });
}

/**
 * Splits a payment between its payers (positive dues) and sharers (negative
 * dues). Returns the sharers first, then the payers, like the legacy code.
 */
export function dividePayment(payment: { amount: number | string; dues: ReadonlyArray<DueInput> }): Due[] {
  // Legacy used parseInt((payment.amount * 100), 10), which truncated e.g.
  // 19.99 * 100 = 1998.9999999999998 to 1998. Rounding approved 2026-12-08.
  const amount = Math.round(Number(payment.amount) * 100);
  const payers = divideFairly(
    payment.dues.filter((due) => due.payer === true),
    amount,
  );
  const sharers = divideFairly(
    payment.dues.filter((due) => due.payer === false),
    amount,
  );
  return sharers.concat(payers);
}

/**
 * Works out each person's balance and who should pay whom.
 * Balances are keyed by participant name, as in the legacy code.
 */
export function resolve(payments: ReadonlyArray<ResolvablePayment>): Resolution {
  let totalMoneySpent = payments
    .map((payment) => payment.amount)
    .reduce<number>((prev, cur) => prev + (cur as number) * 100, 0);
  totalMoneySpent = totalMoneySpent / 100;

  const dues = ([] as Array<{ name: string; amount: number | string }>).concat(
    ...payments.map((payment) => payment.sharers),
  );

  // A plain object on purpose: its key order (integer-like names first) is
  // part of the legacy behaviour. Names that clash with Object.prototype are
  // rejected when participants are added (see isReservedName).
  const test: Record<string, { amount: number }> = {};
  dues.forEach((due) => {
    const user = due.name;
    if (test[user] == null) {
      test[user] = { amount: 0 };
    }
    test[user].amount = 100 * (due.amount as number) + test[user].amount;
  });

  const all: Array<[string, number]> = [];
  const balance: Balance[] = [];
  for (const key in test) {
    const obj = test[key];
    for (const prop in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, prop)) {
        const value = obj[prop as keyof typeof obj];
        all.push([key, value]);
        // Legacy: parseInt(value), which truncated e.g. -28.999999999999996 to -28.
        // Rounding approved 2026-12-09; the settlement lines already used Math.round.
        balance.push({ name: key, balance: Math.round(value) });
      }
    }
  }

  const debtors = all.filter((d) => d[1] > 0);
  const debtees = all.filter((d) => d[1] < 0);
  // sort so that the one who is owed the most is first
  debtors.sort((a, b) => b[1] - a[1]);
  // sort so that the one who owes the most is first
  debtees.sort((a, b) => a[1] - b[1]);
  let processDebt = debtors.shift() as [string, number];

  let leftover = -1;
  const resolved: string[] = [];
  const transfers: Transfer[] = [];
  const record = (from: string, cents: number, to: string) => {
    resolved.push(from + " owes " + cents / 100 + " to " + to);
    transfers.push({ from, to, amount: cents });
  };

  debtees.forEach((debt) => {
    let debtAmount = Math.round(debt[1]);
    do {
      if (processDebt[1] === 0) {
        processDebt = debtors.shift() as [string, number];
      }
      processDebt[1] = Math.round(processDebt[1]);
      leftover = debtAmount + processDebt[1];
      if (leftover > 0) {
        record(debt[0], -debtAmount, processDebt[0]);
        processDebt[1] = leftover;
      } else if (leftover < 0) {
        record(debt[0], processDebt[1], processDebt[0]);
        processDebt[1] = 0;
        debtAmount = leftover;
      } else if (leftover === 0) {
        record(debt[0], -debtAmount, processDebt[0]);
        processDebt[1] = 0;
      }
    } while (leftover < 0);
  });

  return { balance, resolved, transfers, total: totalMoneySpent };
}

/**
 * Names the legacy settlement cannot handle, because it keys a plain object
 * by participant name (e.g. "constructor", "__proto__", "toString").
 */
export function isReservedName(name: string): boolean {
  return name in Object.prototype || name === "__proto__";
}
