// The JALOTA slogan, in four sizes: "hero" (home page), "side" (sidebar), "login" and "foot".
export const SLOGAN = "Features are the Future";

export default function Slogan({ variant = "side", className = "" }) {
  const words = SLOGAN.split(" ");
  return (
    <p className={`slg slg-${variant} ${className}`} aria-label={SLOGAN}>
      <span aria-hidden="true">
        {words.map((w, i) => <span key={i} className={i === words.length - 1 ? "slg-hot" : ""}>{w}{i < words.length - 1 ? " " : ""}</span>)}
      </span>
    </p>
  );
}

// One line that says what the slogan means for JALOTA (home page)
export function SloganLine() {
  return <p className="slg-line">Every feature makes your water smarter: it forecasts, protects the pump, talks back and runs by itself.</p>;
}
