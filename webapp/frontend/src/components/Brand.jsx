// The JALOTA logo. The files are in /public/brand; the lettering has a light version for the dark theme.
// Brand: droplet + lettering side by side (top bars, sidebar, login). BrandStack: the full logo (hero, footer).
export function BrandMark({ className = "" }) {
  return <img className={`jl-mark ${className}`} src="/brand/jalota-mark.png" alt="" aria-hidden="true" draggable="false" />;
}

export default function Brand({ size = "md", className = "" }) {
  return (
    <span className={`jl-brand jl-${size} ${className}`} role="img" aria-label="JALOTA">
      <img className="jl-mark" src="/brand/jalota-mark.png" alt="" aria-hidden="true" draggable="false" />
      <img className="jl-word jl-on-light" src="/brand/jalota-wordmark.png" alt="" aria-hidden="true" draggable="false" />
      <img className="jl-word jl-on-dark" src="/brand/jalota-wordmark-dark.png" alt="" aria-hidden="true" draggable="false" />
    </span>
  );
}

export function BrandStack({ className = "" }) {
  return (
    <span className={`jl-stack ${className}`} role="img" aria-label="JALOTA">
      <img className="jl-on-light" src="/brand/jalota-logo.png" alt="" aria-hidden="true" draggable="false" />
      <img className="jl-on-dark" src="/brand/jalota-logo-dark.png" alt="" aria-hidden="true" draggable="false" />
    </span>
  );
}
