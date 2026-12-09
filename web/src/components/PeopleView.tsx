import { memo, useState, type FormEvent } from "react";
import type { Resolution } from "../../../shared/src/costSharing";
import { LIMITS, type MassikassiEvent, type Participant } from "../../../shared/src/event";
import { api } from "../api";
import { formatCents, initials, sortByName } from "../format";
import type { Mutate } from "../pages/EventPage";

function PersonRow({
  event,
  person,
  cents,
  mutate,
  onRemoved,
}: {
  event: MassikassiEvent;
  person: Participant;
  cents: number;
  mutate: Mutate;
  onRemoved: (person: Participant) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(person.name);
  // Same rule as the API: only people who are in no expense at all (as payer or sharer) can be removed.
  const inPayments = event.payments.some((p) => p.dues.some((d) => d.participantId === person.id));
  const canRemove = !inPayments && event.participants.length > 1;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (await mutate(() => api.renameParticipant(event.id, person.id, name))) setEditing(false);
  }

  if (editing) {
    return (
      <li className="row">
        <form className="rename" onSubmit={save}>
          <input
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={LIMITS.participantName}
            required
            autoFocus
          />
          <button className="button primary small">Save</button>
          <button type="button" className="button small ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      </li>
    );
  }
  return (
    <li className="row">
      <span className="avatar" aria-hidden="true">
        {initials(person.name)}
      </span>
      <span className="row-main">{person.name}</span>
      <span className={`num ${cents > 0 ? "plus" : cents < 0 ? "minus" : "muted"}`}>
        {cents > 0 ? "+" : ""}
        {formatCents(cents)}
      </span>
      {canRemove && (
        <button
          className="icon-button large danger"
          aria-label={`Remove ${person.name}`}
          title="Remove from this event"
          onClick={async () => {
            // No confirm box: the toast that follows offers Undo.
            if (await mutate(() => api.removeParticipant(event.id, person.id))) onRemoved(person);
          }}
        >
          🗑
        </button>
      )}
      <button
        className="icon-button"
        aria-label={`Rename ${person.name}`}
        title="Rename"
        onClick={() => {
          setName(person.name);
          setEditing(true);
        }}
      >
        ✎
      </button>
    </li>
  );
}

export const PeopleView = memo(function PeopleView({
  event,
  resolution,
  mutate,
  onRemoved,
}: {
  event: MassikassiEvent;
  resolution: Resolution;
  mutate: Mutate;
  onRemoved: (person: Participant) => void;
}) {
  const [name, setName] = useState("");
  const byName = new Map(resolution.balance.map((b) => [b.name, b.balance]));

  async function add(e: FormEvent) {
    e.preventDefault();
    if (await mutate(() => api.addParticipant(event.id, name))) setName("");
  }

  return (
    <>
      <div className="section-head">
        <h2>People</h2>
        <span className="muted">{event.participants.length}</span>
      </div>
      {event.participants.length < 2 && (
        <p className="card intro">Add everyone who shares the costs. You can add more people later.</p>
      )}
      <ul className="list card">
        {sortByName(event.participants).map((p) => (
          <PersonRow key={p.id} event={event} person={p} cents={byName.get(p.name) ?? 0} mutate={mutate} onRemoved={onRemoved} />
        ))}
      </ul>
      <p className="hint muted">People who aren't part of any expense can be removed.</p>
      <form className="inline-form" onSubmit={add}>
        <input
          id="add-person"
          aria-label="New person's name"
          placeholder="Add a person"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={LIMITS.participantName}
          required
        />
        <button className="button primary">Add</button>
      </form>
    </>
  );
});
