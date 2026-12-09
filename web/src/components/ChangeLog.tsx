import type { ChangeEntry, MassikassiEvent } from "../../../shared/src/event";
import { formatMoney } from "../format";
import { getLocale } from "../locale";

const WHAT: Record<"description" | "amount" | "date" | "people", string> = {
  description: "name",
  amount: "amount",
  date: "date",
  people: "who paid or shares",
};

function describe(entry: ChangeEntry) {
  switch (entry.kind) {
    case "eventRenamed":
      return <>Event renamed from “{entry.from}” to “{entry.to}”</>;
    case "personAdded":
      return <>{entry.name} added</>;
    case "personRemoved":
      return <>{entry.name} removed</>;
    case "personRestored":
      return <>{entry.name} put back</>;
    case "expenseRestored":
      return (
        <>
          Restored “{entry.description}” <span className="num">{formatMoney(entry.amount)}</span>
        </>
      );
    case "personRenamed":
      return <>{entry.from} renamed to {entry.to}</>;
    case "expenseAdded":
      return (
        <>
          Added “{entry.description}” <span className="num">{formatMoney(entry.amount)}</span>
        </>
      );
    case "expenseDeleted":
      return (
        <>
          Deleted “{entry.description}” <span className="num">{formatMoney(entry.amount)}</span>
        </>
      );
    case "expenseEdited": {
      const details = entry.changed.map((c) =>
        c === "amount" && entry.fromAmount !== undefined ? (
          <span key={c}>
            amount <span className="num">{formatMoney(entry.fromAmount)}</span> →{" "}
            <span className="num">{formatMoney(entry.amount)}</span>
          </span>
        ) : c === "description" && entry.fromDescription !== undefined ? (
          <span key={c}>was “{entry.fromDescription}”</span>
        ) : (
          <span key={c}>{WHAT[c]}</span>
        ),
      );
      return (
        <>
          Edited “{entry.description}”: {details.flatMap((d, i) => (i ? [", ", d] : [d]))}
        </>
      );
    }
  }
}

/** The event's recent changes, newest first. There are no accounts, so it shows what and when, not who. */
export function ChangeLog({ event }: { event: MassikassiEvent }) {
  const log = event.log ?? [];
  if (log.length === 0) return null;
  const format = new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <details className="change-log">
      <summary>Recent changes</summary>
      <ul className="list card">
        {[...log].reverse().map((entry, i) => (
          <li key={i} className="row log-row">
            <span className="row-main">{describe(entry)}</span>
            <small className="muted log-time">{format.format(new Date(entry.at))}</small>
          </li>
        ))}
      </ul>
      <p className="hint muted">Anyone with the link can make changes. The latest {log.length} are listed here.</p>
    </details>
  );
}
