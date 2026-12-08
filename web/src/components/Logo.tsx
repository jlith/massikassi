import { navigate } from "../router";

export function Logo({ small }: { small?: boolean }) {
  return (
    <a
      href="/"
      className={small ? "logo small" : "logo"}
      onClick={(e) => {
        e.preventDefault();
        navigate("/");
      }}
    >
      <img src="/favicon.svg" alt="" width={small ? 28 : 40} height={small ? 28 : 40} />
      <span>Massikassi</span>
    </a>
  );
}
