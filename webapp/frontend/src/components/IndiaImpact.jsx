// Home page: a 3D map of India where JALOTA installations light up city by city, with the water and energy saved growing beneath it.
// The story runs for a few seconds, holds, fades and starts again. Visitors who prefer less motion see the finished picture.
// Where 3D cannot run (WebGL off, very old phone) the same story plays on a flat map.
import { useEffect, useMemo, useRef, useState } from "react";
import { INDIA } from "../lib/indiaMap.js";
import { litAt, parentsOf } from "../lib/indiaNetwork.js";
import { Safe3D } from "./three/SiteScene.jsx";
import IndiaMap3D from "./three/IndiaMap3D.jsx";
import Icon from "./Icon.jsx";

const RUN = 9000, HOLD = 4200, FADE = 900;          // milliseconds: grow, stay, fade out

const ease = (k) => 1 - Math.pow(1 - k, 2.4);        // quick start, calm finish
const fmt = (v, d = 0) => (d ? v.toFixed(d) : Math.round(v).toLocaleString("en-IN"));

// the flat map: each city gets a curved line to the city it grew from
function FlatMap({ lit, newest, done, fading }) {
  const links = useMemo(() => parentsOf(INDIA.cities).map((p, i) => {
    if (!p) return null;
    const a = INDIA.cities[p.from], c = INDIA.cities[i];
    const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2, nx = -(c.y - a.y), ny = c.x - a.x, len = Math.hypot(nx, ny) || 1;
    const bend = Math.min(26, p.dist * 0.22);
    return `M${a.x} ${a.y} Q${(mx + (nx / len) * bend).toFixed(1)} ${(my + (ny / len) * bend).toFixed(1)} ${c.x} ${c.y}`;
  }), []);
  return (
    <svg viewBox={`0 0 ${INDIA.width} ${INDIA.height}`} aria-hidden="true">
      <defs>
        <clipPath id="in-clip"><path d={INDIA.path} /></clipPath>
        <pattern id="in-dots" width="6.5" height="6.5" patternUnits="userSpaceOnUse"><circle cx="3.25" cy="3.25" r="1.1" /></pattern>
        <radialGradient id="in-glow"><stop offset="0" stopColor="#4bd0ff" stopOpacity="0.8" /><stop offset="1" stopColor="#4bd0ff" stopOpacity="0" /></radialGradient>
      </defs>
      <path className="in-land" d={INDIA.path} />
      <g clipPath="url(#in-clip)">
        <rect className="in-saffron" x="0" y="0" width={INDIA.width} height={INDIA.height / 3} />
        <rect className="in-green" x="0" y={(INDIA.height * 2) / 3} width={INDIA.width} height={INDIA.height / 3} />
        <rect className="in-texture" x="0" y="0" width={INDIA.width} height={INDIA.height} fill="url(#in-dots)" />
      </g>
      <path className="in-edge" d={INDIA.path} />
      <g className="in-live" style={{ opacity: fading ? 0 : 1, transition: fading ? `opacity ${FADE}ms ease` : "none" }}>
        {links.map((d, i) => d && lit[i] && <path key={`l${i}`} className="in-link" d={d} pathLength="1" />)}
        {INDIA.cities.map((c, i) => lit[i] && (
          <g key={c.name} className={`in-pin ${i === newest && !done ? "new" : ""}`} transform={`translate(${c.x} ${c.y})`}>
            <circle className="in-halo" r="10" fill="url(#in-glow)" />
            <circle className="in-ring" r="2.6" />
            <circle className="in-core" r="2.4" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export default function IndiaImpact({ installations, water, energy, sample }) {
  const [p, setP] = useState(0);                      // how far the story has got, 0 to 1 (drives the numbers)
  const [fading, setFading] = useState(false);
  const live = useRef({ p: 0, fading: false, done: false });     // the same story for the 3D scene, without re-rendering it
  const last = useRef(0);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      live.current = { p: 1, fading: false, done: true };
      setP(1);
      return undefined;
    }
    let raf = 0, t0 = 0;
    const tick = (now) => {
      t0 ||= now;
      const t = (now - t0) % (RUN + HOLD + FADE);
      const np = t < RUN ? ease(t / RUN) : 1, nf = t >= RUN + HOLD;
      live.current = { p: np, fading: nf, done: np >= 1 };        // every frame, so the 3D scene stays smooth
      if (now - last.current > 45) {                              // about 20 updates a second is plenty for the numbers
        last.current = now;
        setP(np);
        setFading(nf);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const n = INDIA.cities.length;
  const lit = INDIA.cities.map((_, i) => p >= litAt(i, n));
  const newest = lit.lastIndexOf(true);
  const done = p >= 1;
  const make = (key, it, p, plus) => {
    const text = (v) => fmt(v, it.decimals) + (plus ? "+" : "");
    return { key, icon: it.icon, tone: it.tone, label: it.label, unit: it.unit, value: text(it.value * p).replace(/\+$/, plus && done ? "+" : ""), width: text(it.value).length };
  };
  const rows = [make("inst", installations, p, true), make("water", water, p, false), make("energy", energy, p, false)];
  return (
    <div className="lp-impact">
      {sample && <span className="in-sample" title="Placeholder numbers until real ones are published">Sample figures</span>}
      <div className="in-map" role="img" aria-label="3D map of India with JALOTA installations spreading city by city">
        <Safe3D fallback={<FlatMap lit={lit} newest={newest} done={done} fading={fading} />}>
          <IndiaMap3D live={live} />
        </Safe3D>
      </div>
      <dl className="in-stats">
        {rows.map((r) => (
          <div key={r.key} className="in-row" style={{ "--tone": r.tone }}>
            <dt><Icon name={r.icon} size={14} />{r.label}</dt>
            <dd><strong style={{ minWidth: `${r.width + 0.7}ch` }}>{r.value}</strong><small>{r.unit || " "}</small></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
