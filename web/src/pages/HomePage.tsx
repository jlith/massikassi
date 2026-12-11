import { useEffect, useState, type FormEvent } from "react";
import { LIMITS } from "../../../shared/src/event";
import { api } from "../api";
import { LocalePicker } from "../components/LocalePicker";
import { Logo } from "../components/Logo";
import { ThemePicker } from "../components/ThemePicker";
import { formatDate } from "../format";
import { addFavorite, applyStatuses, getFavorites, removeFavorite, type FavoriteEvent } from "../recent";
import { Toast, type ToastContent } from "../components/Toast";
import { eventPath, navigate } from "../router";

export function HomePage() {
  const [name, setName] = useState("");
  const [creatorName, setCreatorName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [favorites, setFavorites] = useState(getFavorites);
  const [toast, setToast] = useState<ToastContent>();

  // Show the stored list at once, then refresh names and "Settled" from the server in one request,
  // so a payment someone else marked shows up without opening the event. Failures keep the stored values.
  useEffect(() => {
    const codes = getFavorites()
      .slice(0, 50)
      .map((f) => f.code);
    if (codes.length === 0) return;
    let cancelled = false;
    api
      .eventStatus(codes)
      .then(({ events }) => {
        if (cancelled) return;
        applyStatuses(events);
        setFavorites(getFavorites());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function unfavorite(f: FavoriteEvent) {
    removeFavorite(f.code);
    setFavorites(getFavorites());
    setToast({
      message: `Removed ${f.name} from favorites`,
      action: {
        label: "Undo",
        run: () => {
          addFavorite(f);
          setFavorites(getFavorites());
        },
      },
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const event = await api.createEvent({ name, creatorName, email: email || undefined });
      // Events you create are favorites from the start.
      addFavorite({ code: event.id, name: event.name, opened: new Date().toISOString() });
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

      <section className="recent favorites">
        <h2>Favorites</h2>
        {favorites.length > 0 ? (
          <ul className="list card">
            {favorites.map((f) => (
              <li key={f.code} className="row">
                <a
                  className="row-main"
                  href={eventPath(f.code)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(eventPath(f.code));
                  }}
                >
                  <strong>{f.name}</strong>
                  <small className="muted favorite-meta">
                    {f.settled && (
                      <span className="settled-badge">
                        <span className="settled-badge-check" aria-hidden="true">
                          ✓
                        </span>
                        Settled
                      </span>
                    )}
                    <span>Opened {formatDate(f.opened)}</span>
                  </small>
                </a>
                <button
                  className="icon-button large favorite-star on"
                  aria-label={`Remove ${f.name} from favorites`}
                  title="Remove from favorites"
                  onClick={() => unfavorite(f)}
                >
                  ★
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card empty-favorites muted">
            Events you create show up here. To add an event someone shared with you, open it and tap ☆ next to its
            name.
          </p>
        )}
        <p className="hint muted">Favorites are kept only in this browser. The server never stores your list.</p>
      </section>
      {toast && <Toast toast={toast} onDone={() => setToast(undefined)} />}
    </div>
  );
}
