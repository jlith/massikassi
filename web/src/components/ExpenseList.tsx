import { paymentsNewestFirst, type MassikassiEvent, type Payment } from "../../../shared/src/event";
import { formatDate, formatMoney, sortByName } from "../format";
import { MoneyTotals } from "./MoneyTotals";

/** A settle-up payment: who paid whom back. */
function settlementNames(event: MassikassiEvent, payment: Payment) {
  const name = (payer: boolean) =>
    event.participants.find((p) => p.id === payment.dues.find((d) => d.payer === payer)?.participantId)?.name ?? "?";
  return { from: name(true), to: name(false) };
}

function summary(event: MassikassiEvent, payment: Payment): string {
  const people = sortByName(event.participants);
  const names = (payer: boolean) => {
    const ids = new Set(payment.dues.filter((d) => d.payer === payer).map((d) => d.participantId));
    return people.filter((p) => ids.has(p.id)).map((p) => p.name);
  };
  const payers = names(true);
  const sharers = names(false);
  const everyone = sharers.length === event.participants.length && event.participants.length > 2;
  const split = everyone ? "everyone" : sharers.length > 3 ? `${sharers.length} people` : sharers.join(", ");
  return `${payers.join(" & ")} ${payment.amount < 0 ? "received" : "paid"} · for ${split}${payment.split === "custom" ? " (custom split)" : ""}`;
}

export function ExpenseList({
  event,
  highlight,
  onOpen,
  onAdd,
  onAddPeople,
}: {
  event: MassikassiEvent;
  /** Id of an expense to highlight, e.g. one that was just added. */
  highlight?: string;
  onOpen: (payment: Payment) => void;
  onAdd: () => void;
  onAddPeople: () => void;
}) {
  if (event.payments.length === 0) {
    return (
      <div className="empty card">
        <p className="empty-title">No expenses yet</p>
        <p className="muted">
          {event.participants.length < 2
            ? "Add the people in your group on the People tab, then add the first expense."
            : "Add the first expense and MASSIKASSI works out who owes whom."}
        </p>
        {event.participants.length < 2 ? (
          <button className="button primary" onClick={onAddPeople}>
            Add people
          </button>
        ) : (
          <button className="button primary" onClick={onAdd}>
            Add expense
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="section-head">
        <h2>Expenses</h2>
        <MoneyTotals payments={event.payments} />
      </div>
      {/* On desktop the add button sits here, above the list; phones use the floating one. */}
      <button className="button primary desktop-add" onClick={onAdd}>
        <span aria-hidden="true">＋</span> Add expense
      </button>
      <ul className="list card">
        {paymentsNewestFirst(event.payments).map((payment) => (
          <li key={payment.id}>
            <button
              className={`row expense${payment.settlement ? " settlement" : ""}${payment.id === highlight ? " just-added" : ""}`}
              ref={payment.id === highlight ? (el) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" }) : undefined}
              onClick={() => onOpen(payment)}
            >
              {payment.settlement ? (
                <span className="row-main">
                  <strong>
                    {settlementNames(event, payment).from} → {settlementNames(event, payment).to}
                  </strong>
                  <small className="muted">Paid back</small>
                </span>
              ) : (
                <span className="row-main">
                  <strong>{payment.description}</strong>
                  <small className="muted">{summary(event, payment)}</small>
                </span>
              )}
              <span className="row-end">
                <strong className="num">{formatMoney(payment.amount)}</strong>
                <small className="muted">{formatDate(payment.created)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
