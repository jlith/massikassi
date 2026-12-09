import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { parseAmountInput, type MassikassiEvent, type Payment } from "../../../shared/src/event";
import { api } from "../api";
import { decimalSeparator, formatAmountInput, fromDateInput, toDateInput } from "../format";
import type { Mutate } from "../pages/EventPage";

/** What to record: a new settle-up payment from a "who pays whom" line, or an existing one to edit. */
export type Settling =
  | { fromId: string; toId: string; cents: number; payment?: undefined }
  | { payment: Payment; fromId: string; toId: string; cents: number };

/**
 * "Mark paid": records that one person paid another back, as an ordinary
 * payment paid by the debtor and shared only by the creditor. The amount can
 * be lowered for a partial payment.
 */
export function SettleSheet({
  event,
  settling,
  mutate,
  onSaved,
  onDeleted,
  onClose,
}: {
  event: MassikassiEvent;
  settling: Settling;
  mutate: Mutate;
  onSaved: (message: string) => void;
  onDeleted: (payment: Payment) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const amountId = useId();
  const { payment, fromId, toId } = settling;
  const name = (id: string) => event.participants.find((p) => p.id === id)?.name ?? "?";
  const [amount, setAmount] = useState(formatAmountInput(settling.cents / 100));
  const [base] = useState(() => payment?.created ?? new Date().toISOString());
  const [created, setCreated] = useState(toDateInput(base));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    const parsed = parseAmountInput(amount);
    if (parsed === undefined) return setError(`Enter the amount as a number, e.g. 12${decimalSeparator()}50`);
    setBusy(true);
    setError(undefined);
    const body = {
      description: `${name(fromId)} → ${name(toId)}`,
      amount: amount.trim(),
      payerIds: [fromId],
      sharerIds: [toId],
      settlement: true as const,
      created: fromDateInput(created, payment ? base : new Date().toISOString()),
      ...(payment ? { ifModified: payment.modified } : {}),
    };
    const updated = await mutate(
      () => (payment ? api.editPayment(event.id, payment.id, body) : api.addPayment(event.id, body)),
      setError,
    );
    setBusy(false);
    if (updated) {
      onClose();
      onSaved(payment ? "Payment saved" : `Marked paid: ${name(fromId)} → ${name(toId)}`);
    }
  }

  async function remove() {
    if (!payment) return;
    setBusy(true);
    const updated = await mutate(() => api.deletePayment(event.id, payment.id, payment.modified), setError);
    setBusy(false);
    if (updated) {
      onClose();
      onDeleted(payment);
    }
  }

  return (
    <dialog ref={dialog} className="sheet" onClose={onClose} onCancel={onClose}>
      <form onSubmit={save} className="form" noValidate>
        <div className="sheet-head">
          <h2>{payment ? "Edit payment" : "Mark paid"}</h2>
          <button type="button" className="icon-button large" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="settle-who">
          <strong>{name(fromId)}</strong> paid <strong>{name(toId)}</strong>
        </p>
        <div className="two-col">
          <label htmlFor={amountId}>
            <span>Amount</span>
            <input
              id={amountId}
              className="num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </label>
          <label>
            <span>Date</span>
            <input type="date" value={created} onChange={(e) => setCreated(e.target.value)} required />
          </label>
        </div>
        <p className="hint muted">
          {payment
            ? "Deleting this payment brings the debt back."
            : "Lower the amount if only part of it was paid. The payment shows in the expenses, and deleting it brings the debt back."}
        </p>
        <div className="sheet-footer">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="sheet-actions">
            {payment && (
              <button type="button" className="button danger ghost" onClick={remove} disabled={busy}>
                Delete
              </button>
            )}
            <button className="button primary" disabled={busy}>
              {busy ? "Saving…" : payment ? "Save" : "Mark paid"}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
