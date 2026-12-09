import { Logo } from "../components/Logo";
import { navigate } from "../router";

export function NotFound({ message = "This page doesn't exist." }: { message?: string }) {
  return (
    <div className="page center">
      <Logo />
      <h1>Not found</h1>
      <p className="muted">{message}</p>
      <button className="button primary" onClick={() => navigate("/")}>
        Go to the front page
      </button>
    </div>
  );
}
