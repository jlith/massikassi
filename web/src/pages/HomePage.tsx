import { useState, type FormEvent } from "react";
import { LIMITS } from "../../../shared/src/event";
import { api } from "../api";
import { LocalePicker } from "../components/LocalePicker";
import { Logo } from "../components/Logo";
import { ThemePicker } from "../components/ThemePicker";
import { formatDate } from "../format";
import { forgetEvent, getRecent, rememberEvent } from "../recent";
import { eventPath, navigate } from "../router";

export function HomePage() {
  const [name, setName] = useState("");
  const [creatorName, setCreatorName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [recent, setRecent] = useState(getRecent);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const event = await api.createEvent({ name, creatorName, email: email || undefined });
      rememberEvent(event.id, event.name);
      navigate(eventPath(event.id));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="page home">
      <header className="hero">
        <div className="topbar">
          <Logo />
          <div className="topbar-actions">
            <ThemePicker />
            <LocalePicker />
          </div>
        </div>
        <h1>Share costs with your group</h1>
        <p className="lead">
          Trips, cabins, flatmates, parties. Write down who paid what and MASSIKASSI tells everyone who owes whom. No
          sign-up: everyone with the link can join in.
        </p>
      </header>

      <form className="card form" onSubmit={submit}>
        <h2>Start a new event</h2>
        <label>
          <span>Event name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Cabin weekend"
            maxLength={LIMITS.eventName}
            required
            autoFocus
          />
        </label>
        <label>
          <span>Your name</span>
          <input
            value={creatorName}
            onChange={(e) => setCreatorName(e.target.value)}
            placeholder="e.g. Liisa"
            maxLength={LIMITS.participantName}
            autoComplete="given-name"
            required
          />
        </label>
        <label>
          <span>
            Email <em className="muted">optional</em>
          </span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="We'll send you the link"
            autoComplete="email"
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary block" disabled={busy}>
          {busy ? "Creating…" : "Create event"}
        </button>
      </form>

      {recent.length > 0 && (
        <section className="recent">
          <h2>Your recent events</h2>
          <ul className="list card">
            {recent.map((r) => (
              <li key={r.code} className="row">
                <a
                  className="row-main"
                  href={eventPath(r.code)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(eventPath(r.code));
                  }}
                >
                  <strong>{r.name}</strong>
                  <small className="muted">Opened {formatDate(r.visited)}</small>
                </a>
                <button
                  className="icon-button large"
                  aria-label={`Remove ${r.name} from this list`}
                  title="Remove from this list"
                  onClick={() => {
                    forgetEvent(r.code);
                    setRecent(getRecent());
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <p className="hint muted">This list is kept only in this browser.</p>
        </section>
      )}
    </div>
  );
}
