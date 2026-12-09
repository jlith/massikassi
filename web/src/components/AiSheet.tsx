import { useEffect, useId, useRef, useState } from "react";

/** A friendly robot head. Drawn in currentColor, so it follows both themes. */
export function RobotIcon() {
  return (
    <svg className="robot-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3.2v2.6" />
        <rect x="4.5" y="6" width="15" height="12.5" rx="4" />
        <path d="M2.6 11v3.4M21.4 11v3.4" />
        <path d="M9.3 15.2q2.7 1.9 5.4 0" />
      </g>
      <circle cx="12" cy="2.6" r="1.3" fill="currentColor" />
      <circle cx="9.2" cy="11" r="1.45" fill="currentColor" />
      <circle cx="14.8" cy="11" r="1.45" fill="currentColor" />
    </svg>
  );
}

/** The connector address: one for all events. */
export function mcpUrl(): string {
  return `${window.location.origin}/api/mcp`;
}

/** An address with a Copy button next to it. */
function CopyField({ label, value, onCopied }: { label: string; value: string; onCopied: () => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied();
    } catch {
      // No clipboard access (e.g. an old browser): select the text for a manual copy.
      input.current?.select();
    }
  }

  return (
    <div className="copy-field">
      <label htmlFor={id}>
        <span>{label}</span>
      </label>
      <div className="copy-row">
        <input id={id} ref={input} readOnly value={value} onFocus={(e) => e.target.select()} spellCheck={false} />
        <button type="button" className="button small" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/**
 * How to let an AI assistant work with the event: add MASSIKASSI to the AI
 * tool once as a connector, then give it the event's link.
 */
export function AiSheet({ code, onClose, onToast }: { code: string; onClose: () => void; onToast: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const eventLink = `${window.location.origin}/e/${code}`;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="sheet ai-sheet" onClose={onClose} onCancel={onClose} aria-labelledby="ai-sheet-title">
      <div className="sheet-head">
        <h2 id="ai-sheet-title">Use with an AI tool</h2>
        <button type="button" className="icon-button large" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <p>
        An AI assistant can read your events and add expenses, people and payments, for example from a photo of a
        receipt. MASSIKASSI still does all the math.
      </p>
      <ol className="ai-steps">
        <li>
          <CopyField label="Add MASSIKASSI to the AI tool once" value={mcpUrl()} onCopied={() => onToast("Connector address copied")} />
          <p className="hint muted">
            In Claude, open Settings → Connectors → Add custom connector and paste this address. Other tools that
            support remote MCP servers work the same way.
          </p>
        </li>
        <li>
          <CopyField label="Then give it this event's link" value={eventLink} onCopied={() => onToast("Event link copied")} />
          <p className="hint muted">
            Paste it in the chat with your request. The assistant can remember the link, so next time you can just
            name the event.
          </p>
        </li>
      </ol>
      <p className="hint muted">Anyone with the event link can see and edit the event. Every change shows in the change history.</p>
    </dialog>
  );
}
