import { EventPage } from "./pages/EventPage";
import { HomePage } from "./pages/HomePage";
import { NotFound } from "./pages/NotFound";
import { usePath } from "./router";

export function App() {
  const path = usePath();
  if (path === "/") return <HomePage />;
  const match = path.match(/^\/e\/([A-Za-z0-9_-]+)\/?$/);
  if (match) return <EventPage key={match[1]} code={match[1]} />;
  return <NotFound />;
}
