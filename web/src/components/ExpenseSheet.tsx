import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  divideAmong,
  LIMITS,
  parseAmountInput,
  toCents,
  type MassikassiEvent,
  type Payment,
} from "../../../shared/src/event";
import { api, type PaymentInput } from "../api";
import { decimalSeparator, formatAmountInput, sortByName, formatCents, formatMoney, fromDateInput, toDateInput } from "../format";
import type { Mutate } from "../pages/EventPage";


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
      {share !== undefined && <span className="toggle-share num">{formatMoney(share)}</span>}
    </label>
  );
}

/**
 * Shares typed by hand, by participant id. null = split equally.
 * Shares are typed without a sign; for a negative amount they count as negative.
 */
type CustomShares = Record<string, string> | null;

function initialCustom(payment: Payment | null): CustomShares {
  if (payment?.split !== "custom") return null;
  return Object.fromEntries(
    payment.dues.filter((d) => !d.payer).map((d) => [d.participantId, formatAmountInput(Math.abs(d.amount))]),
  );
}

export function ExpenseSheet({
  event,
  payment,
  mutate,
  onAdded,
  onDeleted,
  onClose,
}: {
  event: MassikassiEvent;
  /** null = add a new expense */
  payment: Payment | null;
  mutate: Mutate;
  /** Called with the updated event after a new expense was saved. */
  onAdded: (updated: MassikassiEvent) => void;
  /** Called with the deleted expense, so it can be put back (Undo). */
  onDeleted: (payment: Payment) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const amountId = useId();
  // Algorithms always get event.participants in its stored order (it decides
  // who gets leftover cents); the lists below only show it sorted by name.
  const people = event.participants;
  const listed = sortByName(people);
  const everyone = people.map((p) => p.id);

  const [description, setDescription] = useState(payment?.description ?? "");
  // The sign is kept apart from the typed number: phone number pads have no
  // minus key, so a +/− button in front of the amount sets it.
  const [negative, setNegative] = useState(payment ? payment.amount < 0 : false);
  const [amount, setAmount] = useState(payment ? formatAmountInput(Math.abs(payment.amount)) : "");
  const [base] = useState(() => payment?.created ?? new Date().toISOString());
  const [created, setCreated] = useState(toDateInput(base));
  // No payer is picked in advance: the user always chooses who paid.
  const [payerIds, setPayerIds] = useState<string[]>(() =>
    payment ? payment.dues.filter((d) => d.payer).map((d) => d.participantId) : [],
  );
  const [sharerIds, setSharerIds] = useState<string[]>(() =>
    payment ? payment.dues.filter((d) => !d.payer).map((d) => d.participantId) : everyone,
  );
  const [custom, setCustom] = useState<CustomShares>(() => initialCustom(payment));
  // Shares typed by hand in a custom split. "Share the rest equally" fills in everyone else.
  // A saved custom split counts as typed throughout.
  const [typed, setTyped] = useState<ReadonlySet<string>>(
    () => new Set(payment?.split === "custom" ? payment.dues.filter((d) => !d.payer).map((d) => d.participantId) : []),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const inOrder = (ids: Iterable<string>) => {
    const set = new Set(ids);
    return everyone.filter((p) => set.has(p));
  };

  const typedAmount = parseAmountInput(amount);
  const parsedAmount = typedAmount === undefined ? undefined : negative ? -typedAmount : typedAmount;

  // Equal split preview, using exactly the same division the server stores.
  const equal = useMemo(() => {
    if (parsedAmount === undefined) return undefined;
    const dues = divideAmong(people, parsedAmount, payerIds, sharerIds);
    return {
      paid: new Map(dues.filter((d) => d.payer).map((d) => [d.participantId, d.amount])),
      share: new Map(dues.filter((d) => !d.payer).map((d) => [d.participantId, Math.abs(d.amount)])),
    };
  }, [parsedAmount, people, payerIds, sharerIds]);

  // Custom split: what's left to allocate, in cents.
  const customCents = custom
    ? sharerIds.map((id) => parseAmountInput(custom[id] ?? "", true))
    : [];
  const invalidShare = customCents.some((c) => c === undefined);
  const unallocated =
    custom && parsedAmount !== undefined && !invalidShare
      ? toCents(Math.abs(parsedAmount)) - customCents.reduce<number>((sum, c) => sum + toCents(c!), 0)
      : 0;

  // What's left for the people whose share wasn't typed by hand, in cents.
  const untyped = sharerIds.filter((id) => !typed.has(id));
  const rest =
    custom && parsedAmount !== undefined && !invalidShare
      ? toCents(Math.abs(parsedAmount)) -
        sharerIds.reduce((sum, id, i) => (typed.has(id) ? sum + toCents(customCents[i]!) : sum), 0)
      : undefined;
  const canShareRest = unallocated !== 0 && untyped.length > 0 && rest !== undefined && rest >= 0;

  function shareRest() {
    if (!custom || rest === undefined) return;
    // The same equal division as everywhere else, applied to what's left.
    const dues = divideAmong(people, rest / 100, [], untyped);
    const next = { ...custom };
    for (const d of dues) next[d.participantId] = formatAmountInput(Math.abs(d.amount));
    setCustom(next);
  }

  function toggleSharer(id: string, on: boolean) {
    setSharerIds(on ? inOrder([...sharerIds, id]) : sharerIds.filter((p) => p !== id));
    if (custom) {
      const next = { ...custom };
      // Someone added after the split was adjusted starts at zero.
      if (on) next[id] = "0";
      else delete next[id];
      setCustom(next);
      if (!on && typed.has(id)) setTyped(new Set([...typed].filter((t) => t !== id)));
    }
  }

  function setAllSharers(on: boolean) {
    if (!on) {
      setSharerIds([]);
      if (custom) setCustom({});
      return;
    }
    if (custom) setCustom(Object.fromEntries(everyone.map((id) => [id, custom[id] ?? "0"])));
    setSharerIds(everyone);
  }

  function editShare(id: string, value: string) {
    // The first manual edit switches to a custom split, starting from the equal shares.
    const next: Record<string, string> = custom
      ? { ...custom }
      : Object.fromEntries(
          sharerIds.map((p) => [p, equal?.share.has(p) ? formatAmountInput(equal.share.get(p)!) : "0"]),
        );
    next[id] = value;
    setCustom(next);
    if (!typed.has(id)) setTyped(new Set([...typed, id]));
    if (!sharerIds.includes(id)) setSharerIds(inOrder([...sharerIds, id]));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!description.trim()) return setError("Write what the expense was");
    if (parsedAmount === undefined) return setError(`Enter the amount as a number, e.g. 12${decimalSeparator()}50`);
    if (payerIds.length === 0) return setError(negative ? "Pick who received it" : "Pick who paid");
    if (sharerIds.length === 0) return setError("Pick who the expense is shared by");
    if (custom && invalidShare) return setError("Each share must be a number with at most two decimals");
    if (unallocated !== 0) return setError("The shares must add up to the amount");
    setBusy(true);
    setError(undefined);
    const signed = (share: string) => (negative ? `-${share.trim()}` : share);
    const body: PaymentInput = {
      description,
      amount: negative ? `-${amount.trim()}` : amount.trim(),
      payerIds,
      ...(custom
        ? { shares: Object.fromEntries(sharerIds.map((id) => [id, signed(custom[id] ?? "0")])) }
        : { sharerIds }),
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
      if (!payment) onAdded(updated);
    }
  }

  async function remove() {
    // No confirm box: the toast that follows offers Undo.
    if (!payment) return;
    setBusy(true);
    const updated = await mutate(() => api.deletePayment(event.id, payment.id, payment.modified), setError);
    setBusy(false);
    if (updated) {
      onClose();
      onDeleted(payment);
    }
  }

  const allShared = sharerIds.length === people.length;

  function typeAmount(value: string) {
    // A minus typed on a keyboard flips the sign button instead.
    const sign = /^\s*[-\u2212]/.exec(value);
    if (sign) {
      setNegative(!negative);
      value = value.slice(sign[0].length);
    }
    setAmount(value);
  }

  return (
    <dialog ref={dialog} className="sheet" onClose={onClose} onCancel={onClose}>
      <form onSubmit={save} className="form" noValidate>
        <div className="sheet-head">
          <h2>{payment ? "Edit expense" : "Add expense"}</h2>
          <button type="button" className="icon-button large" aria-label="Close" onClick={onClose}>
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
          <div>
            <label htmlFor={amountId}>
              <span>Amount</span>
            </label>
            <div className="amount-field">
              <button
                type="button"
                className={negative ? "sign-button negative" : "sign-button"}
                aria-label={negative ? "Negative amount, tap to make it positive" : "Positive amount, tap to make it negative"}
                aria-pressed={negative}
                onClick={() => setNegative(!negative)}
              >
                {negative ? "\u2212" : "+"}
              </button>
              <input
                id={amountId}
                className="num"
                inputMode="decimal"
                value={amount}
                onChange={(e) => typeAmount(e.target.value)}
                placeholder={`0${decimalSeparator()}00`}
                required
              />
            </div>
          </div>
          <label>
            <span>Date</span>
            <input type="date" value={created} onChange={(e) => setCreated(e.target.value)} required />
          </label>
        </div>

        {negative && (
          <p className="hint muted">
            A negative amount is money received, like a refund or a loan from the group. Whoever received it owes
            it to the people it's shared by.
          </p>
        )}

        <fieldset>
          <legend>{negative ? "Received by" : "Paid by"}</legend>
          <div className="toggles">
            {listed.map((p) => (
              <PersonToggle
                key={p.id}
                label={p.name}
                checked={payerIds.includes(p.id)}
                share={payerIds.length > 1 ? equal?.paid.get(p.id) : undefined}
                onChange={(on) => setPayerIds(on ? inOrder([...payerIds, p.id]) : payerIds.filter((x) => x !== p.id))}
              />
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>
            Shared by
            {custom && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  setCustom(null);
                  setTyped(new Set());
                }}
              >
                Split equally
              </button>
            )}
            <button type="button" className="link" onClick={() => setAllSharers(!allShared)}>
              {allShared ? "Clear" : "Everyone"}
            </button>
          </legend>
          <ul className="shares">
            {listed.map((p) => {
              const on = sharerIds.includes(p.id);
              const value = custom
                ? (custom[p.id] ?? "")
                : on && equal?.share.has(p.id)
                  ? formatAmountInput(equal.share.get(p.id)!)
                  : "";
              return (
                <li key={p.id} className={on ? "share on" : "share"}>
                  <label className="share-name">
                    <input type="checkbox" checked={on} onChange={(e) => toggleSharer(p.id, e.target.checked)} />
                    <span>{p.name}</span>
                  </label>
                  <input
                    className="num share-amount"
                    inputMode="decimal"
                    aria-label={`${p.name}'s share`}
                    value={value}
                    placeholder="0"
                    onChange={(e) => editShare(p.id, e.target.value)}
                  />
                </li>
              );
            })}
          </ul>
        </fieldset>

        {/* Sticky footer: messages stay visible next to the button without scrolling. */}
        <div className="sheet-footer">
          {custom && unallocated !== 0 && (
            <p className="unallocated" role="status">
              {unallocated > 0 ? "Unallocated" : "Over by"} <strong className="num">{formatCents(Math.abs(unallocated))}</strong>
              {canShareRest && (
                <button type="button" className="link share-rest" onClick={shareRest}>
                  Share the rest equally
                </button>
              )}
            </p>
          )}
          {custom && invalidShare && (
            <p className="unallocated" role="status">
              Shares must be numbers with at most two decimals
            </p>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="sheet-actions">
          {payment && (
            <button type="button" className="button danger ghost" onClick={remove} disabled={busy}>
              Delete
            </button>
          )}
          <button className="button primary" disabled={busy || (custom !== null && (unallocated !== 0 || invalidShare))}>
            {busy ? "Saving…" : payment ? "Save" : "Add expense"}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
