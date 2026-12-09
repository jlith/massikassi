import { LocalePicker } from "./components/LocalePicker";
import { useLocale } from "./locale";
import { EventPage } from "./pages/EventPage";
import { HomePage } from "./pages/HomePage";
import { NotFound } from "./pages/NotFound";
import { usePath } from "./router";

export function App() {
  const path = usePath();
  // Subscribing here re-renders the whole app when the format changes.
  useLocale();
  const match = path.match(/^\/e\/([A-Za-z0-9_-]+)\/?$/);
  const page = path === "/" ? <HomePage /> : match ? <EventPage key={match[1]} code={match[1]} /> : <NotFound />;
  return (
    <>
      {page}
      <LocalePicker />
    </>
  );
}
