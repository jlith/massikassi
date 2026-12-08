import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { divideAmong, LIMITS, parseAmountInput, type MassikassiEvent, type Payment } from "../../../shared/src/event";
import { api, type PaymentInput } from "../api";
import { decimalSeparator, formatAmountInput, formatMoney, fromDateInput, toDateInput } from "../format";
import type { Mutate } from "../pages/EventPage";

const payerKey = (code: string) => `massikassi.payer.${code}`;

function PersonToggle({
  label,
  checked,
  share,
  onChange,
}: {
  label: string;
  checked: boolean;
  share?: number;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={checked ? "toggle on" : "toggle"}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-name">{label}</span>
      {share !== undefined && <span className="toggle-share num">{formatMoney(Math.abs(share))}</span>}
    </label>
  );
}

export function ExpenseSheet({
  event,
  payment,
  mutate,
  onClose,
}: {
  event: MassikassiEvent;
  /** null = add a new expense */
  payment: Payment | null;
  mutate: Mutate;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const people = event.participants;
  const everyone = people.map((p) => p.id);

  const [description, setDescription] = useState(payment?.description ?? "");
  const [amount, setAmount] = useState(payment ? formatAmountInput(payment.amount) : "");
  const [base] = useState(() => payment?.created ?? new Date().toISOString());
  const [created, setCreated] = useState(toDateInput(base));
  const [payerIds, setPayerIds] = useState<string[]>(() => {
    if (payment) return payment.dues.filter((d) => d.payer).map((d) => d.participantId);
    const remembered = localStorage.getItem(payerKey(event.id));
    return [remembered && everyone.includes(remembered) ? remembered : everyone[0]];
  });
  const [sharerIds, setSharerIds] = useState<string[]>(() =>
    payment ? payment.dues.filter((d) => !d.payer).map((d) => d.participantId) : everyone,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const toggle = (list: string[], id: string, on: boolean) =>
    on ? everyone.filter((p) => p === id || list.includes(p)) : list.filter((p) => p !== id);

  // Live preview, using exactly the same division the server stores.
  const parsedAmount = parseAmountInput(amount);
  const validAmount = parsedAmount !== undefined;
  const preview = useMemo(() => {
    if (parsedAmount === undefined || payerIds.length === 0 || sharerIds.length === 0) return undefined;
    const dues = divideAmong(people, parsedAmount, payerIds, sharerIds);
    return {
      paid: new Map(dues.filter((d) => d.payer).map((d) => [d.participantId, d.amount])),
      share: new Map(dues.filter((d) => !d.payer).map((d) => [d.participantId, d.amount])),
    };
  }, [parsedAmount, people, payerIds, sharerIds]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!validAmount) return setError(`Enter the amount as a number, e.g. 12${decimalSeparator}50`);
    if (payerIds.length === 0) return setError("Pick who paid");
    if (sharerIds.length === 0) return setError("Pick who the expense is shared by");
    setBusy(true);
    setError(undefined);
    const body: PaymentInput = {
      description,
      amount: amount.trim(),
      payerIds,
      sharerIds,
      created: fromDateInput(created, payment ? base : new Date().toISOString()),
    };
    const ok = await mutate(
      () => (payment ? api.editPayment(event.id, payment.id, body) : api.addPayment(event.id, body)),
      setError,
    );
    setBusy(false);
    if (ok) {
      if (payerIds.length === 1) localStorage.setItem(payerKey(event.id), payerIds[0]);
      onClose();
    }
  }

  async function remove() {
    if (!payment || !window.confirm(`Delete "${payment.description}"?`)) return;
    setBusy(true);
    if (await mutate(() => api.deletePayment(event.id, payment.id), setError)) onClose();
    setBusy(false);
  }

  const allShared = sharerIds.length === people.length;

  return (
    <dialog ref={dialog} className="sheet" onClose={onClose} onCancel={onClose}>
      <form onSubmit={save} className="form">
        <div className="sheet-head">
          <h2>{payment ? "Edit expense" : "Add expense"}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <label>
          <span>What was it?</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Groceries"
            maxLength={LIMITS.description}
            required
            autoFocus={!payment}
          />
        </label>
        <div className="two-col">
          <label>
            <span>Amount</span>
            <input
              className="num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={`0${decimalSeparator}00`}
              required
            />
          </label>
          <label>
            <span>Date</span>
            <input type="date" value={created} onChange={(e) => setCreated(e.target.value)} required />
          </label>
        </div>

        <fieldset>
          <legend>Paid by</legend>
          <div className="toggles">
            {people.map((p) => (
              <PersonToggle
                key={p.id}
                label={p.name}
                checked={payerIds.includes(p.id)}
                share={payerIds.length > 1 ? preview?.paid.get(p.id) : undefined}
                onChange={(on) => setPayerIds(toggle(payerIds, p.id, on))}
              />
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>
            Shared by
            <button type="button" className="link" onClick={() => setSharerIds(allShared ? [] : everyone)}>
              {allShared ? "Clear" : "Everyone"}
            </button>
          </legend>
          <div className="toggles">
            {people.map((p) => (
              <PersonToggle
                key={p.id}
                label={p.name}
                checked={sharerIds.includes(p.id)}
                share={preview?.share.get(p.id)}
                onChange={(on) => setSharerIds(toggle(sharerIds, p.id, on))}
              />
            ))}
          </div>
        </fieldset>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="sheet-actions">
          {payment && (
            <button type="button" className="button danger ghost" onClick={remove} disabled={busy}>
              Delete
            </button>
          )}
          <button className="button primary" disabled={busy}>
            {busy ? "Saving…" : payment ? "Save" : "Add expense"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
