import type { Resolution } from "../../../shared/src/costSharing";
import type { MassikassiEvent } from "../../../shared/src/event";
import { formatCents, formatMoney, compareNames, sortByName } from "../format";

export function BalancesView({ event, resolution }: { event: MassikassiEvent; resolution: Resolution }) {
  const { balance, total } = resolution;
  // Display order only: who pays whom, alphabetically by payer, then payee.
  const compare = compareNames();
  const transfers = [...resolution.transfers].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  const byName = new Map(balance.map((b) => [b.name, b.balance]));
  const rows = sortByName(event.participants).map((p) => ({ name: p.name, cents: byName.get(p.name) ?? 0 }));
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.cents)));

  return (
    <>
      <div className="section-head">
        <h2>Settle up</h2>
      </div>
      {transfers.length === 0 ? (
        <p className="card settled">{event.payments.length ? "All settled. Nobody owes anything." : "Nothing to settle yet."}</p>
      ) : (
        <ul className="list card">
          {transfers.map((t, i) => (
            <li key={i} className="row transfer">
              <span className="row-main">
                <span>
                  <strong>{t.from}</strong> pays <strong>{t.to}</strong>
                </span>
              </span>
              <strong className="num">{formatCents(t.amount)}</strong>
            </li>
          ))}
        </ul>
      )}

      <div className="section-head">
        <h2>Balances</h2>
        <span className="muted">
          Spent <strong className="num">{formatMoney(total)}</strong>
        </span>
      </div>
      <ul className="list card balances">
        {rows.map((r) => (
          <li key={r.name} className="row balance-row">
            <span className="row-main">{r.name}</span>
            <span className="bar" aria-hidden="true">
              <span
                className={r.cents >= 0 ? "bar-fill plus" : "bar-fill minus"}
                style={{ width: `${(Math.abs(r.cents) / max) * 100}%` }}
              />
            </span>
            <strong className={`num ${r.cents > 0 ? "plus" : r.cents < 0 ? "minus" : ""}`}>
              {r.cents > 0 ? "+" : ""}
              {formatCents(r.cents)}
            </strong>
          </li>
        ))}
      </ul>
      <p className="hint muted">Plus means the group owes them money, minus means they owe the group.</p>
    </>
  );
}
