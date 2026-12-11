import { memo, useEffect, useId, useState } from "react";
import type { Resolution, Transfer } from "../../../shared/src/costSharing";
import type { MassikassiEvent } from "../../../shared/src/event";
import { formatCents, formatDate, compareNames, sortByName } from "../format";
import { getFocusPerson, setFocusPerson } from "../recent";
import { MoneyTotals } from "./MoneyTotals";
import { moneyTotals } from "../../../shared/src/event";
import { isSettled, lastSettlement } from "../../../shared/src/settled";

export const BalancesView = memo(function BalancesView({
  event,
  resolution,
  onAddPeople,
  onMarkPaid,
}: {
  event: MassikassiEvent;
  resolution: Resolution;
  onAddPeople: () => void;
  /** Opens "Mark paid" for one "who pays whom" line. */
  onMarkPaid: (transfer: Transfer) => void;
}) {
  const selectId = useId();
  // Whose view to show, remembered per event in this browser. "" = everyone.
  const [focusId, setFocusId] = useState(() => getFocusPerson(event.id));
  const focus = event.participants.find((p) => p.id === focusId);
  useEffect(() => setFocusPerson(event.id, focus?.id ?? ""), [event.id, focus?.id]);

  // Display order only: who pays whom, alphabetically by payer, then payee.
  const compare = compareNames();
  const allTransfers = [...resolution.transfers].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  const transfers = focus ? allTransfers.filter((t) => t.from === focus.name || t.to === focus.name) : allTransfers;
  const byName = new Map(resolution.balance.map((b) => [b.name, b.balance]));
  const people = sortByName(event.participants);
  const rows = people.map((p) => ({ id: p.id, name: p.name, cents: byName.get(p.name) ?? 0 }));
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.cents)));
  const focusCents = focus ? (byName.get(focus.name) ?? 0) : 0;
  const settled = isSettled(event, resolution);

  if (event.participants.length < 2 && event.payments.length === 0) {
    return (
      <div className="empty card">
        <p className="empty-title">Who's in?</p>
        <p className="muted">
          Add the people in your group first. Then add expenses, and this page shows who owes whom.
        </p>
        <button className="button primary" onClick={onAddPeople}>
          Add people
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="section-head">
        <h2>Settle up</h2>
        {event.participants.length > 2 && !settled && (
          <span className="focus-picker">
            <label htmlFor={selectId} className="muted">
              Show for
            </label>
            <select id={selectId} value={focus?.id ?? ""} onChange={(e) => setFocusId(e.target.value)}>
              <option value="">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
      {settled && <SettledBanner event={event} />}
      {!settled && focus && event.payments.length > 0 && (
        <p className="card focus-summary" role="status">
          {focusCents < 0 ? (
            <>
              <strong>{focus.name}</strong> owes <strong className="num minus">{formatCents(-focusCents)}</strong> in
              total.
            </>
          ) : focusCents > 0 ? (
            <>
              <strong>{focus.name}</strong> gets back <strong className="num plus">{formatCents(focusCents)}</strong> in
              total.
            </>
          ) : (
            <>
              <strong>{focus.name}</strong> is all square.
            </>
          )}
        </p>
      )}
      {settled ? null : transfers.length === 0 ? (
        !focus && (
          <p className="card settled">
            {event.payments.length
              ? "All settled. Nobody owes anything."
              : "Nothing to settle yet. Add the first expense."}
          </p>
        )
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
              <button
                className="button small mark-paid"
                aria-label={`Mark paid: ${t.from} pays ${t.to} ${formatCents(t.amount)}`}
                onClick={() => onMarkPaid(t)}
              >
                Mark paid
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="section-head">
        <h2>Balances</h2>
        <MoneyTotals payments={event.payments} />
      </div>
      <ul className="list card balances">
        {rows.map((r) => (
          <li key={r.name}>
            <button
              type="button"
              className={r.id === focus?.id ? "row balance-row focused" : "row balance-row"}
              aria-pressed={r.id === focus?.id}
              // Tap a name to see only their lines; tap it again to see everyone.
              onClick={() => setFocusId(r.id === focus?.id ? "" : r.id)}
            >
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
            </button>
          </li>
        ))}
      </ul>
      <p className="hint muted">Plus means the group owes them money, minus means they owe the group.</p>
    </>
  );
});

/** Shown in place of the "who pays whom" list once nobody owes anything. */
function SettledBanner({ event }: { event: MassikassiEvent }) {
  const expenses = event.payments.filter((p) => !p.settlement).length;
  const { spent } = moneyTotals(event.payments);
  const last = lastSettlement(event);
  return (
    <div className="card settled-banner" role="status">
      <p className="settled-title">
        <span className="settled-check" aria-hidden="true">
          ✓
        </span>
        <span className="settled-kicker">Quest complete</span>
        All settled
      </p>
      <p className="settled-text">Nobody owes anything.</p>
      <p className="settled-meta muted">
        {expenses} {expenses === 1 ? "expense" : "expenses"} · Spent <strong className="num">{formatCents(spent)}</strong>
      </p>
      {last && <p className="settled-meta muted">Last payment marked {formatDate(last)}</p>}
    </div>
  );
}
