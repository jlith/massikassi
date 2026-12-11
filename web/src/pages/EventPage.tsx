import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { MassikassiEvent, Participant, Payment } from "../../../shared/src/event";
import { settle } from "../../../shared/src/event";
import type { Transfer } from "../../../shared/src/costSharing";
import { api, ApiError } from "../api";
import { ChangeLog } from "../components/ChangeLog";
import { BalancesView } from "../components/BalancesView";
import { EventHeader } from "../components/EventHeader";
import { isSettled } from "../../../shared/src/settled";
import { ExpenseList } from "../components/ExpenseList";
import { ExpenseSheet } from "../components/ExpenseSheet";
import { SettleSheet, type Settling } from "../components/SettleSheet";
import { PeopleView } from "../components/PeopleView";
import { Toast, type ToastContent } from "../components/Toast";
import { formatMoney } from "../format";
import { addFavorite, isFavorite, refreshFavorite, removeFavorite } from "../recent";
import { NotFound } from "./NotFound";

type Tab = "expenses" | "balances" | "people";
const TABS: Array<[Tab, string]> = [
  ["balances", "Balances"],
  ["expenses", "Expenses"],
  ["people", "People"],
];

/**
 * Runs an API call that returns the updated event. Resolves to true on success.
 * Errors go to onError when given (e.g. to show them inside a dialog), otherwise to a toast.
 */
export type Mutate = (
  call: () => Promise<MassikassiEvent>,
  onError?: (message: string) => void,
) => Promise<MassikassiEvent | undefined>;

export function EventPage({ code }: { code: string }) {
  const [event, setEvent] = useState<MassikassiEvent>();
  const [loadError, setLoadError] = useState<ApiError>();
  const [toast, setToastContent] = useState<ToastContent>();
  const setToast = useCallback((message: string) => setToastContent({ message }), []);
  const [tab, setTab] = useState<Tab>("balances");
  // undefined = closed, null = new expense, Payment = editing
  const [editing, setEditing] = useState<Payment | null>();
  // "Mark paid", or editing a settle-up payment.
  const [settling, setSettling] = useState<Settling>();
  // The expense that was just added, highlighted briefly in the list.
  const [justAdded, setJustAdded] = useState<string>();
  const firstLoad = useRef(true);

  useEffect(() => {
    if (!justAdded) return;
    const timer = setTimeout(() => setJustAdded(undefined), 2500);
    return () => clearTimeout(timer);
  }, [justAdded]);

  function onAdded(before: MassikassiEvent, after: MassikassiEvent) {
    const known = new Set(before.payments.map((p) => p.id));
    setJustAdded(after.payments.find((p) => !known.has(p.id))?.id);
    setToast("Expense added");
    setTab("expenses"); // on phones, show the list with the new expense
  }

  /** Arrow keys, Home and End move between the tabs, as screen reader users expect. */
  function moveTab(e: KeyboardEvent) {
    const ids = TABS.map(([id]) => id);
    const i = ids.indexOf(tab);
    const next =
      e.key === "ArrowRight" ? ids[(i + 1) % ids.length]
      : e.key === "ArrowLeft" ? ids[(i + ids.length - 1) % ids.length]
      : e.key === "Home" ? ids[0]
      : e.key === "End" ? ids[ids.length - 1]
      : undefined;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  const showPeople = useCallback(() => {
    setTab("people");
    // On desktop every panel is visible already: go straight to the name field.
    requestAnimationFrame(() => document.getElementById("add-person")?.focus());
  }, []);
  const addExpense = useCallback(() => setEditing(null), []);

  const load = useCallback(async () => {
    try {
      const loaded = await api.getEvent(code);
      // A new event has only its creator: open it where the group gets added.
      if (firstLoad.current && loaded.participants.length < 2) setTab("people");
      firstLoad.current = false;
      setEvent(loaded);
      setLoadError(undefined);
    } catch (e) {
      setLoadError(e as ApiError);
    }
  }, [code]);

  useEffect(() => {
    load();
    // Pick up changes made by others when coming back to the tab.
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const mutate: Mutate = useCallback(async (call, onError: (message: string) => void = setToast) => {
    try {
      const updated = await call();
      setEvent(updated);
      return updated;
    } catch (e) {
      onError((e as Error).message);
      // Someone else changed the event in between: show their changes.
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) load();
      return undefined;
    }
  }, [load, setToast]);

  /** After a delete: a toast that can put the expense or person back as it was. */
  const offerUndo = useCallback(
    (message: string, restore: () => Promise<MassikassiEvent>) =>
      setToastContent({
        message,
        action: {
          label: "Undo",
          run: async () => {
            if (await mutate(restore)) setToast("Restored");
          },
        },
      }),
    [mutate, setToast],
  );

  const onPaymentDeleted = useCallback(
    (payment: Payment) =>
      offerUndo(
        payment.settlement
          ? `Deleted payment ${payment.description} ${formatMoney(payment.amount)}`
          : `Deleted “${payment.description}” ${formatMoney(payment.amount)}`,
        () => api.restorePayment(code, payment),
      ),
    [offerUndo, code],
  );
  const onPersonRemoved = useCallback(
    (person: Participant) => offerUndo(`Removed ${person.name}`, () => api.restoreParticipant(code, person)),
    [offerUndo, code],
  );

  const openPayment = useCallback((payment: Payment) => {
    if (!payment.settlement) return setEditing(payment);
    const id = (payer: boolean) => payment.dues.find((d) => d.payer === payer)?.participantId ?? "";
    setSettling({ payment, fromId: id(true), toId: id(false), cents: Math.round(payment.amount * 100) });
  }, []);

  const participants = event?.participants;
  const markPaid = useCallback(
    (transfer: Transfer) => {
      const id = (name: string) => participants?.find((p) => p.name === name)?.id ?? "";
      setSettling({ fromId: id(transfer.from), toId: id(transfer.to), cents: transfer.amount });
    },
    [participants],
  );

  const resolution = useMemo(() => (event ? settle(event) : undefined), [event]);
  const settled = event && resolution ? isSettled(event, resolution) : false;

  // Favorites (kept only in this browser): the star in the header adds or removes this event.
  const [favorite, setFavorite] = useState(() => isFavorite(code));
  useEffect(() => {
    // Keep the front page's name and "Settled" up to date for a favorite event.
    if (event) refreshFavorite(event.id, event.name, settled);
  }, [event, settled]);
  const toggleFavorite = useCallback(() => {
    if (!event) return;
    if (isFavorite(event.id)) {
      removeFavorite(event.id);
      setFavorite(false);
      setToast("Removed from favorites");
    } else {
      addFavorite({ code: event.id, name: event.name, opened: new Date().toISOString(), settled });
      setFavorite(true);
      setToast("Added to favorites. Find it on the front page.");
    }
  }, [event, settled, setToast]);

  if (loadError?.status === 404) {
    return <NotFound message="There's no event at this link. Check that you copied the whole link." />;
  }
  if (!event || !resolution) {
    return (
      <div className="page center">
        {loadError ? (
          <>
            <p className="error">{loadError.message}</p>
            <button className="button" onClick={load}>
              Try again
            </button>
          </>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </div>
    );
  }

  return (
    <div className="page event">
      <EventHeader event={event} mutate={mutate} onToast={setToast} settled={settled}
        favorite={favorite}
        onToggleFavorite={toggleFavorite}
      />

      <nav className="tabs" role="tablist" aria-label="Event" onKeyDown={moveTab}>
        {TABS.map(([id, label]) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className="tab"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="event-grid">
        <section
          className="panel expenses"
          data-active={tab === "expenses"}
          id="panel-expenses"
          role="tabpanel"
          aria-labelledby="tab-expenses"
        >
          <ExpenseList
            event={event}
            highlight={justAdded}
            onOpen={openPayment}
            onAdd={addExpense}
            onAddPeople={showPeople}
          />
          <ChangeLog event={event} />
        </section>
        <aside className="side">
          <section className="panel" data-active={tab === "balances"} id="panel-balances" role="tabpanel" aria-labelledby="tab-balances">
            <BalancesView event={event} resolution={resolution} onAddPeople={showPeople} onMarkPaid={markPaid} />
          </section>
          <section className="panel" data-active={tab === "people"} id="panel-people" role="tabpanel" aria-labelledby="tab-people">
            <PeopleView event={event} resolution={resolution} mutate={mutate} onRemoved={onPersonRemoved} />
          </section>
        </aside>
      </div>

      <button className="fab button primary" onClick={addExpense}>
        <span aria-hidden="true">＋</span> Add expense
      </button>

      {editing !== undefined && (
        <ExpenseSheet
          event={event}
          payment={editing}
          mutate={mutate}
          onAdded={(updated) => onAdded(event, updated)}
          onDeleted={onPaymentDeleted}
          onClose={() => setEditing(undefined)}
        />
      )}
      {settling && (
        <SettleSheet
          event={event}
          settling={settling}
          mutate={mutate}
          onSaved={setToast}
          onDeleted={onPaymentDeleted}
          onClose={() => setSettling(undefined)}
        />
      )}
      {toast && <Toast toast={toast} onDone={() => setToastContent(undefined)} />}
    </div>
  );
}
