import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme";
import "./styles.css";
import "./theme-comic.css";
import "./themes/glass.css"; // the default theme, so it ships with the main stylesheet

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
