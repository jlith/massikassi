import { useEffect, useRef } from "react";

/** How long a toast stays up. Tapping it closes it sooner. */
const TOAST_MS = 3500;
/** Toasts with an action (Undo) stay up longer, so there's time to react. */
const ACTION_TOAST_MS = 30_000;

export interface ToastContent {
  message: string;
  action?: { label: string; run: () => void };
}

export function Toast({ toast, onDone }: { toast: ToastContent; onDone: () => void }) {
  // Keep the latest callback without restarting the timer: the page passes a
  // new function on every render, which used to keep the toast up for good.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), toast.action ? ACTION_TOAST_MS : TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  return (
    <div className={toast.action ? "toast has-action" : "toast"} role="status" onClick={() => done.current()}>
      <span className="toast-message">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          onClick={(e) => {
            e.stopPropagation();
            done.current();
            toast.action!.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
