import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A small button that opens a listbox below it, closed by Escape or a click outside.
 * Used by the locale and theme pickers in the top bar.
 */
export function Dropdown({
  label,
  buttonLabel,
  menuLabel,
  children,
}: {
  /** What the button shows, e.g. "fi". */
  label: ReactNode;
  /** Accessible name of the button, including the current value. */
  buttonLabel: string;
  /** Accessible name and tooltip of the menu. */
  menuLabel: string;
  /** The options; call close() after a choice. */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="locale-picker" ref={root}>
      <button
        type="button"
        className="button small"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={buttonLabel}
        title={menuLabel}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div className="locale-menu card" role="listbox" aria-label={menuLabel}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
