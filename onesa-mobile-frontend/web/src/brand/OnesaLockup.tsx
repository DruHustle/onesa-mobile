/**
 * The Onesa Mobile lockup: [mark] onesa mobile, one accessible name.
 * Styles live in public/brand/onesa-lockup.css (also used by 404.html).
 * tone "dark" is for navy or forest backgrounds, "light" for pale ones.
 */
export function OnesaLockup({ tone = "dark" }: { tone?: "dark" | "light" }) {
  return (
    <span className="onesa-lockup" data-tone={tone} role="img" aria-label="Onesa Mobile">
      <span className="onesa-lockup-mark" aria-hidden="true"><i /><i /><i /></span>
      <span className="onesa-lockup-text" aria-hidden="true">
        <span className="onesa-lockup-word">onesa</span>
        <span className="onesa-lockup-product">mobile</span>
      </span>
    </span>
  );
}
