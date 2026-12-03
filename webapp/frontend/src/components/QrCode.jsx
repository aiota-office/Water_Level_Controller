// A QR code drawn as crisp SVG squares (prints sharply at any size). Uses the small qrcode-generator library.
import qrcode from "qrcode-generator";
import { useMemo } from "react";

export default function QrCode({ text, size = 120, level = "M", className = "", title }) {
  const cells = useMemo(() => {
    const qr = qrcode(0, level);
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const dark = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push(`M${c} ${r}h1v1h-1z`);
    return { n, d: dark.join("") };
  }, [text, level]);
  const pad = 2;
  return (
    <svg className={`qr ${className}`} width={size} height={size} viewBox={`${-pad} ${-pad} ${cells.n + pad * 2} ${cells.n + pad * 2}`}
      shapeRendering="crispEdges" role="img" aria-label={title || `QR code: ${text}`}>
      <rect x={-pad} y={-pad} width={cells.n + pad * 2} height={cells.n + pad * 2} fill="#fff" />
      <path d={cells.d} fill="#000" />
    </svg>
  );
}
