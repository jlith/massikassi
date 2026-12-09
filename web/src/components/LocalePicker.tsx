import { availableLocales, setLocale, useLocale } from "../locale";
import { Dropdown } from "./Dropdown";

/**
 * Short form of a locale tag: "fi-FI" -> "fi", "sv-SE" -> "sv", "en-US" -> "en",
 * because those regions are the language's default and format the same.
 * "en-GB" stays "en-gb", since it formats differently from "en".
 */
export function shortTag(locale: string): string {
  try {
    const tag = new Intl.Locale(locale);
    const defaultRegion = new Intl.Locale(tag.language).maximize().region;
    if (!tag.region || tag.region === defaultRegion) return tag.language;
  } catch {
    // not a valid tag: show it as it is
  }
  return locale.toLowerCase();
}

function sample(locale: string): string {
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(1234.5);
  const date = new Intl.DateTimeFormat(locale).format(new Date(2026, 11, 31));
  return `${number} · ${date}`;
}

/** A button showing the current format ("fi"), opening a list of the browser's languages. */
export function LocalePicker() {
  const locale = useLocale();

  // One entry per short tag: "en" and "en-US" would look identical.
  const seen = new Set<string>();
  const locales = [locale, ...availableLocales()].filter((l) => {
    const key = shortTag(l);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <Dropdown
      label={shortTag(locale)}
      buttonLabel={`Number and date format: ${shortTag(locale)}`}
      menuLabel="Number and date format"
    >
      {(close) => (
        <>
          {locales.map((l) => (
            <button
              key={l}
              type="button"
              role="option"
              aria-selected={l === locale}
              className="locale-option"
              onClick={() => {
                setLocale(l);
                close();
              }}
            >
              <strong>{shortTag(l)}</strong>
              <span className="muted num">{sample(l)}</span>
            </button>
          ))}
          {locales.length < 2 && <p className="hint muted">Add languages in your browser's settings to get more choices.</p>}
        </>
      )}
    </Dropdown>
  );
}
