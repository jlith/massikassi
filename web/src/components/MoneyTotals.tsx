import { moneyTotals, type Payment } from "../../../shared/src/event";
import { formatCents } from "../format";

/**
 * "Spent 163,45 · Received 50,00": money spent and money received (refunds,
 * loans) shown apart, so a loan doesn't look like it lowered the spending.
 */
export function MoneyTotals({ payments }: { payments: ReadonlyArray<Payment> }) {
  const { spent, received } = moneyTotals(payments);
  return (
    <span className="muted totals">
      Spent <strong className="num">{formatCents(spent)}</strong>
      {received > 0 && (
        <>
          {" · "}Received <strong className="num">{formatCents(received)}</strong>
        </>
      )}
    </span>
  );
}
