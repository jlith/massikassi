import { navigate } from "../router";

/**
 * The original MASSIKASSI wordmark: the blocky letters from the first version of the app
 * (legacy/public/img/massikassi_alpha.png), traced to an SVG on its 75 × 11 block grid.
 * It is drawn in currentColor, so it follows the theme's text colour.
 */
const WORDMARK = "M0 0h11v3h-11zM12 0h7v3h-7zM12 4h7v3h-7zM20 0h7v3h-7zM20 4h7v3h-7zM20 8h7v3h-7zM28 0h7v3h-7zM28 4h7v3h-7zM28 8h7v3h-7zM36 0h3v11h-3zM40 0h3v3h-3zM40 8h3v3h-3zM44 0h3v3h-3zM44 8h3v3h-3zM48 0h7v3h-7zM48 4h7v3h-7zM56 0h7v3h-7zM56 4h7v3h-7zM56 8h7v3h-7zM64 0h7v3h-7zM64 4h7v3h-7zM64 8h7v3h-7zM72 0h3v11h-3zM0 3h3v8h-3zM4 3h3v8h-3zM8 3h3v8h-3zM12 3h3v1h-3zM12 7h3v4h-3zM16 3h3v1h-3zM16 7h3v4h-3zM20 3h3v1h-3zM28 3h3v1h-3zM40 3h7v2h-7zM40 6h7v2h-7zM48 3h3v1h-3zM48 7h3v4h-3zM52 3h3v1h-3zM52 7h3v4h-3zM56 3h3v1h-3zM64 3h3v1h-3zM40 5h6v1h-6zM24 7h3v1h-3zM32 7h3v1h-3zM60 7h3v1h-3zM68 7h3v1h-3z";

export function Logo({ small }: { small?: boolean }) {
  const height = small ? 14 : 22;
  return (
    <a
      href="/"
      className={small ? "logo small" : "logo"}
      aria-label="MASSIKASSI"
      onClick={(e) => {
        e.preventDefault();
        navigate("/");
      }}
    >
      <img className="logo-icon" src="/favicon.svg" alt="" width={small ? 24 : 34} height={small ? 24 : 34} />
      <svg className="wordmark" viewBox="0 0 75 11" height={height} width={(height * 75) / 11} aria-hidden="true" shapeRendering="crispEdges">
        <path fill="currentColor" d={WORDMARK} />
      </svg>
    </a>
  );
}
