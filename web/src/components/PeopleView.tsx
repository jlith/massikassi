import { useState, type FormEvent } from "react";
import type { Resolution } from "../../../shared/src/costSharing";
import { LIMITS, type MassikassiEvent, type Participant } from "../../../shared/src/event";
import { api } from "../api";
import { formatCents, initials } from "../format";
import type { Mutate } from "../pages/EventPage";

function PersonRow({ event, person, cents, mutate }: { event: MassikassiEvent; person: Participant; cents: number; mutate: Mutate }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(person.name);
  const inPayments = event.payments.some((p) => p.dues.some((d) => d.participantId === person.id));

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
          {!inPayments && (
            <button
              type="button"
              className="button small danger"
              onClick={() => mutate(() => api.removeParticipant(event.id, person.id))}
            >
              Remove
            </button>
          )}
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
      <button
        className="icon-button"
        aria-label={`Edit ${person.name}`}
        title="Rename or remove"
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

export function PeopleView({ event, resolution, mutate }: { event: MassikassiEvent; resolution: Resolution; mutate: Mutate }) {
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
      <ul className="list card">
        {event.participants.map((p) => (
          <PersonRow key={p.id} event={event} person={p} cents={byName.get(p.name) ?? 0} mutate={mutate} />
        ))}
      </ul>
      <form className="inline-form" onSubmit={add}>
        <input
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
}
