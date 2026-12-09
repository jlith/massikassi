import { setTheme, THEMES, useTheme } from "../theme";
import { Dropdown } from "./Dropdown";

/** A button showing a swatch of the current look, opening the list of themes. Sits next to the locale picker. */
export function ThemePicker() {
  const theme = useTheme();
  const name = THEMES.find((t) => t.id === theme)?.name ?? theme;

  return (
    <Dropdown label={<span className={`theme-swatch small ${theme}`} />} buttonLabel={`Theme: ${name}`} menuLabel="Theme">
      {(close) =>
        THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="option"
            aria-selected={t.id === theme}
            className="locale-option theme-option"
            onClick={() => {
              setTheme(t.id);
              close();
            }}
          >
            <span className={`theme-swatch ${t.id}`} aria-hidden="true" />
            <span className="theme-option-text">
              <strong>{t.name}</strong>
              <span className="muted">{t.description}</span>
            </span>
          </button>
        ))
      }
    </Dropdown>
  );
}
