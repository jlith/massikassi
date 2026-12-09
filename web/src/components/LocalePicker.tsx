import { availableLocales, setLocale, useLocale } from "../locale";

function label(locale: string, all: string[]): string {
  let name = locale;
  try {
    // "suomi" rather than "suomi (Suomi)", unless two choices share the language (en-US and en-GB).
    const language = new Intl.Locale(locale).language;
    const ambiguous = all.filter((l) => new Intl.Locale(l).language === language).length > 1;
    name = new Intl.DisplayNames([locale], { type: "language" }).of(ambiguous ? locale : language) ?? locale;
  } catch {
    // keep the tag
  }
  const sample = `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(1234.5)} · ${new Intl.DateTimeFormat(locale).format(new Date(2026, 11, 31))}`;
  return `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)} (${sample})`;
}

/** Lets the user pick the number and date format from the browser's languages. */
export function LocalePicker() {
  const locale = useLocale();
  const locales = availableLocales();
  if (!locales.includes(locale)) locales.unshift(locale);
  return (
    <footer className="footer">
      <label className="locale-picker">
        <span>Number and date format</span>
        <select value={locale} onChange={(e) => setLocale(e.target.value)} disabled={locales.length < 2}>
          {locales.map((l) => (
            <option key={l} value={l}>
              {label(l, locales)}
            </option>
          ))}
        </select>
      </label>
      {locales.length < 2 && (
        <p className="muted hint">To get more choices, add languages in your browser's settings.</p>
      )}
    </footer>
  );
}
