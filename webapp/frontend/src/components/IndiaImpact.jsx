// Home page: a 3D map of India where JALOTA installations light up city by city, with the water and energy saved growing beneath it.
// The story runs for a few seconds, holds, fades and starts again. Visitors who prefer less motion see the finished picture.
// Where 3D cannot run (WebGL off, very old phone) the same story plays on a flat map.
//
// Nothing here re-renders while the story runs: the timer writes the counting numbers straight into the page and hands the
// progress to the 3D scene through a ref. (Re-rendering about 20 times a second made React's loop guard trip on busy phones.)
import { memo, useEffect, useMemo, useReducer, useRef } from "react";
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
      <path className="in-states" d={INDIA.states} />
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

// The flat map follows the story on its own gentle timer (only used when 3D is not available)
function FlatMapLive({ live }) {
  const [, tick] = useReducer((x) => x + 1, 0);
  useEffect(() => { const id = setInterval(tick, 100); return () => clearInterval(id); }, []);
  const { p, fading, done } = live.current;
  const n = INDIA.cities.length;
  const lit = INDIA.cities.map((_, i) => p >= litAt(i, n));
  return <FlatMap lit={lit} newest={lit.lastIndexOf(true)} done={done} fading={fading} />;
}

function IndiaImpact({ installations, water, energy, sample }) {
  const live = useRef({ p: 0, fading: false, done: false });     // how far the story has got; read by the 3D scene and the flat map
  const numEls = useRef([]);                                      // the three counting numbers
  const rows = useMemo(() => [
    { key: "inst", it: installations, plus: true },
    { key: "water", it: water, plus: false },
    { key: "energy", it: energy, plus: false },
  ].map((r) => ({ ...r, width: fmt(r.it.value, r.it.decimals).length + (r.plus ? 1 : 0) })), [installations, water, energy]);
  const text = (r, p, done) => fmt(r.it.value * p, r.it.decimals) + (r.plus && done ? "+" : "");

  useEffect(() => {
    const paint = (p, done) => rows.forEach((r, i) => { const el = numEls.current[i]; if (el) el.textContent = text(r, p, done); });
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      live.current = { p: 1, fading: false, done: true };
      paint(1, true);
      return undefined;
    }
    let raf = 0, t0 = 0, last = 0;
    const tick = (now) => {
      t0 ||= now;
      const t = (now - t0) % (RUN + HOLD + FADE);
      const p = t < RUN ? ease(t / RUN) : 1;
      live.current = { p, fading: t >= RUN + HOLD, done: p >= 1 };    // every frame, so the 3D scene stays smooth
      if (now - last > 45) { last = now; paint(p, p >= 1); }          // about 20 times a second is plenty for the numbers
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rows]);                                                        // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="lp-impact">
      {sample && <span className="in-sample" title="Placeholder numbers until real ones are published">Sample figures</span>}
      <div className="in-map" role="img" aria-label="3D map of India with JALOTA installations spreading city by city">
        <Safe3D fallback={<FlatMapLive live={live} />}>
          <IndiaMap3D live={live} />
        </Safe3D>
      </div>
      <dl className="in-stats">
        {rows.map((r, i) => (
          <div key={r.key} className="in-row" style={{ "--tone": r.it.tone }}>
            <dt><Icon name={r.it.icon} size={14} />{r.it.label}</dt>
            <dd><strong ref={(el) => { numEls.current[i] = el; }} style={{ minWidth: `${r.width + 0.7}ch` }}>{text(r, 0, false)}</strong><small>{r.it.unit || " "}</small></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default memo(IndiaImpact);       // the page around it updates now and then (the live demo): this card does not need to follow
