import { useState, type FormEvent } from "react";
import { LIMITS, type MassikassiEvent } from "../../../shared/src/event";
import { api } from "../api";
import { AiSheet, RobotIcon } from "./AiSheet";
import { formatDate } from "../format";
import type { Mutate } from "../pages/EventPage";
import { LocalePicker } from "./LocalePicker";
import { Logo } from "./Logo";
import { ThemePicker } from "./ThemePicker";

export function EventHeader({
  event,
  mutate,
  onToast,
  settled = false,
  favorite,
  onToggleFavorite,
}: {
  event: MassikassiEvent;
  /** Nobody owes anything (see settled.ts): shows a "Settled" badge under the title. */
  settled?: boolean;
  /** Whether this event is in this browser's favorites (front page list). */
  favorite: boolean;
  onToggleFavorite: () => void;
  mutate: Mutate;
  onToast: (message: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(event.name);
  const [aiOpen, setAiOpen] = useState(false);

  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: event.name, text: `Join "${event.name}" on MASSIKASSI`, url });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      onToast("Link copied. Anyone with the link can see and edit this event.");
    } catch {
      window.prompt("Copy this link:", url);
    }
  }

  async function rename(e: FormEvent) {
    e.preventDefault();
    if (await mutate(() => api.renameEvent(event.id, name))) setRenaming(false);
  }

  return (
    <header className="event-header">
      <div className="topbar">
        <Logo small />
        <div className="topbar-actions">
          <ThemePicker />
          <LocalePicker />
          <button
            className="button small ai-button"
            onClick={() => setAiOpen(true)}
            aria-label="Use with an AI tool"
            title="Use with an AI tool"
          >
            <RobotIcon />
          </button>
          <button className="button small" onClick={share} aria-label="Share link">
            <span>
              Share<span className="share-link-word"> link</span>
            </span>
          </button>
        </div>
      </div>
      {aiOpen && <AiSheet code={event.id} onClose={() => setAiOpen(false)} onToast={onToast} />}
      {renaming ? (
        <form className="rename" onSubmit={rename}>
          <input
            aria-label="Event name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={LIMITS.eventName}
            required
            autoFocus
          />
          <button className="button primary small">Save</button>
          <button type="button" className="button small ghost" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <h1 className="event-title">
          <span className="event-name">{event.name}</span>
          <button
            className="icon-button"
            aria-label="Rename event"
            title="Rename event"
            onClick={() => {
              setName(event.name);
              setRenaming(true);
            }}
          >
            ✎
          </button>
          <button
            className={favorite ? "icon-button favorite-star on" : "icon-button favorite-star"}
            aria-pressed={favorite}
            aria-label="Favorite"
            title={favorite ? "Remove from favorites" : "Add to favorites"}
            onClick={onToggleFavorite}
          >
            {favorite ? "★" : "☆"}
          </button>
        </h1>
      )}
      <p className="muted small-text event-meta">
        {settled && <span className="settled-badge">
            <span className="settled-badge-check" aria-hidden="true">
              ✓
            </span>
            Settled
          </span>}
        <span>
          Created by {event.createdBy} on {formatDate(event.created)}
        </span>
      </p>
    </header>
  );
}
