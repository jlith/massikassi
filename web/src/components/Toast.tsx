import { useEffect, useRef } from "react";

/** How long a toast stays up. Tapping it closes it sooner. */
const TOAST_MS = 3500;

export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  // Keep the latest callback without restarting the timer: the page passes a
  // new function on every render, which used to keep the toast up for good.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), TOAST_MS);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div className="toast" role="status" onClick={() => done.current()}>
      {message}
    </div>
  );
}
