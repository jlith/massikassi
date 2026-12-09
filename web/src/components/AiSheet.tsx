import { useEffect, useRef, useState } from "react";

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

/** The event's MCP address, for AI tools that can add expenses from receipts and the like. */
export function mcpUrl(code: string): string {
  return `${window.location.origin}/api/mcp/${code}`;
}

/**
 * Shows the MCP address of the event, with a copy button and a line on how
 * to add it to an AI tool.
 */
export function AiSheet({ code, onClose, onToast }: { code: string; onClose: () => void; onToast: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const url = mcpUrl(code);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      onToast("MCP address copied");
    } catch {
      // No clipboard access (e.g. an old browser): select the text for a manual copy.
      input.current?.select();
    }
  }

  return (
    <dialog ref={dialog} className="sheet ai-sheet" onClose={onClose} onCancel={onClose} aria-labelledby="ai-sheet-title">
      <div className="sheet-head">
        <h2 id="ai-sheet-title">Use with an AI tool</h2>
        <button type="button" className="icon-button large" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <p>
        An AI assistant can read this event and add expenses, people and payments, for example from a photo of
        a receipt. MASSIKASSI still does all the math.
      </p>
      <label className="ai-url">
        <span>MCP address</span>
        <input ref={input} readOnly value={url} onFocus={(e) => e.target.select()} spellCheck={false} />
      </label>
      <p className="hint muted">
        In Claude, open Settings → Connectors → Add custom connector and paste the address. Other tools that support
        remote MCP servers work the same way.
      </p>
      <p className="hint muted">
        Like the event link, anyone with this address can see and edit the event. Every change shows in the change
        history.
      </p>
      <div className="sheet-footer">
        <div className="sheet-actions">
          <button type="button" className="button primary" onClick={copy}>
            {copied ? "Copied" : "Copy address"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
