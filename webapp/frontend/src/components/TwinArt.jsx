// Digital-twin pictures for the "Made for every kind of site" cards: a cutaway apartment block, a house with a wireframe
// half, and a farm with a pivot sprinkler. Every picture shows the same story: tank sensor, pipe, pump, live data.
// Plain SVG, no images to download. Class names start with ta- (see styles-landing.css).

function Defs({ id }) {
  return (
    <defs>
      <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#07131f" /><stop offset="1" stopColor="#12324d" />
      </linearGradient>
      <linearGradient id={`${id}-room`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffd488" stopOpacity="0.55" /><stop offset="1" stopColor="#ff9f43" stopOpacity="0.22" />
      </linearGradient>
      <pattern id={`${id}-grid`} width="8" height="8" patternUnits="userSpaceOnUse">
        <path d="M8 0H0V8" fill="none" stroke="#4fd8ff" strokeWidth="0.5" opacity="0.8" />
      </pattern>
      <filter id={`${id}-glow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6" /></filter>
    </defs>
  );
}

// a live sensor point: a dot with a ring that pulses
const Node = ({ x, y, d = 0, r = 2.6 }) => (
  <g>
    <circle className="ta-ring" cx={x} cy={y} r={r + 2} style={{ "--d": `${d}s` }} />
    <circle className="ta-dot" cx={x} cy={y} r={r} />
  </g>
);

const Room = ({ x, y, w, h, id, lit = true }) => (
  <g>
    <rect className="ta-room" x={x} y={y} width={w} height={h} fill={lit ? `url(#${id}-room)` : "#0e1f31"} />
    {lit && <rect className="ta-furn" x={x + 4} y={y + h - 7} width={Math.min(18, w - 8)} height="5" rx="1.5" />}
    {lit && w > 30 && <rect className="ta-furn" x={x + w - 16} y={y + h - 11} width="10" height="9" rx="1" />}
  </g>
);

function Apartment() {
  const id = "tap";
  const rows = [58, 86, 114];
  return (
    <svg viewBox="0 0 400 200" aria-hidden="true" role="img">
      <Defs id={id} />
      <rect width="400" height="200" fill={`url(#${id}-sky)`} />
      <g className="ta-stars">{[[40, 30], [82, 56], [330, 24], [364, 70], [30, 96], [372, 118], [60, 140]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1" />)}</g>
      {/* ground and building shell */}
      <rect className="ta-ground" x="0" y="172" width="400" height="28" />
      <rect className="ta-plinth" x="90" y="166" width="220" height="10" rx="2" />
      <rect className="ta-shell" x="108" y="48" width="184" height="120" rx="3" />
      <rect className="ta-slab" x="102" y="44" width="196" height="8" rx="2" />
      {/* stair tower on the left */}
      <rect className="ta-stair" x="108" y="52" width="24" height="116" />
      {Array.from({ length: 12 }, (_, i) => <path key={i} className="ta-stairline" d={`M108 ${58 + i * 9} L132 ${64 + i * 9}`} />)}
      {/* three floors of flats */}
      {rows.map((y, r) => (
        <g key={y}>
          <Room id={id} x={136} y={y} w={48} h={24} lit={r !== 1 || true} />
          <Room id={id} x={188} y={y} w={48} h={24} />
          <Room id={id} x={240} y={y} w={48} h={24} lit={r !== 2} />
          <path className="ta-slab-line" d={`M108 ${y + 26} H292`} />
          <Node x={160} y={y + 10} d={r * 0.6} />
          <Node x={264} y={y + 10} d={r * 0.6 + 0.3} />
        </g>
      ))}
      {/* pump room at the bottom */}
      <rect className="ta-room" x="136" y="142" width="152" height="24" fill="#0e1f31" />
      {/* roof: tank, solar panels, AC units */}
      <rect className="ta-tank" x="180" y="26" width="38" height="18" rx="5" />
      <path className="ta-level" d="M182 36 H216" />
      <path className="ta-solar" d="M236 40 L262 34 L286 34 L262 40z M240 43 L266 37 L290 37 L266 43z" />
      <rect className="ta-ac" x="140" y="34" width="14" height="10" rx="2" /><rect className="ta-ac" x="157" y="36" width="12" height="8" rx="2" />
      {/* the water line: roof tank down to the underground tank and pump */}
      <path className="ta-pipe-base" d="M199 44 V146 H240" />
      <path className="ta-pipe" d="M199 44 V146 H240" />
      <rect className="ta-tank ta-amber" x="238" y="144" width="40" height="20" rx="4" />
      <circle className="ta-pump" cx="222" cy="154" r="6" />
      <Node x={199} y={30} d={0.2} r={3} />
      <Node x={258} y={154} d={0.9} r={3} />
      {/* radio from the roof sensor */}
      <path className="ta-wave" d="M210 24 q8 -8 16 0" /><path className="ta-wave ta-w2" d="M206 18 q12 -12 24 0" />
      <rect className="ta-shell-glow" x="108" y="48" width="184" height="120" rx="3" filter={`url(#${id}-glow)`} />
    </svg>
  );
}

function House() {
  const id = "thm";
  const palm = (x, s = 1) => (
    <g transform={`translate(${x} 172) scale(${s})`}>
      <path className="ta-trunk" d="M0 0 Q2 -30 -2 -56" />
      <path className="ta-frond" d="M-2 -56 q-22 -4 -30 14 M-2 -56 q-14 -16 -34 -8 M-2 -56 q6 -22 -4 -30 M-2 -56 q18 -18 34 -8 M-2 -56 q22 -2 30 14 M-2 -56 q-4 -22 14 -28" />
    </g>
  );
  return (
    <svg viewBox="0 0 400 200" aria-hidden="true" role="img">
      <Defs id={id} />
      <rect width="400" height="200" fill={`url(#${id}-sky)`} />
      <circle cx="350" cy="30" r="26" fill="#ffb347" opacity="0.14" />
      {palm(34, 1.1)}{palm(372, 0.95)}{palm(60, 0.8)}
      {/* ground, with the sump cut open below */}
      <rect className="ta-ground" x="0" y="170" width="400" height="30" />
      <path className="ta-road" d="M0 192 H400" />
      {/* lower floor: garage on the left, living area on the right */}
      <rect className="ta-shell" x="70" y="138" width="110" height="32" />
      <rect className="ta-shell" x="180" y="138" width="170" height="32" />
      <rect fill="#f6d9a0" opacity="0.5" x="190" y="144" width="40" height="26" /><rect fill="#7a4a2d" x="242" y="144" width="14" height="26" rx="1" />
      <rect fill="#f6d9a0" opacity="0.5" x="268" y="144" width="70" height="26" />
      <rect fill="#0e1f31" x="78" y="146" width="94" height="24" />
      <path className="ta-car" d="M92 168 v-6 q4 -8 14 -8 h30 q8 0 12 8 v6z" /><circle className="ta-wheel" cx="104" cy="168" r="3.5" /><circle className="ta-wheel" cx="146" cy="168" r="3.5" />
      {/* upper floor: a smaller box on the left, a wide one on the right */}
      <rect className="ta-shell" x="70" y="96" width="110" height="42" />
      <rect className="ta-shell" x="180" y="66" width="170" height="72" />
      <rect className="ta-slab" x="176" y="62" width="180" height="6" rx="2" />
      <rect className="ta-slab" x="64" y="92" width="122" height="6" rx="2" />
      <rect className="ta-room" x="190" y="76" width="64" height="54" fill={`url(#${id}-room)`} />
      <rect className="ta-room" x="262" y="76" width="76" height="54" fill={`url(#${id}-room)`} />
      <rect className="ta-furn" x="196" y="118" width="24" height="9" rx="2" /><rect className="ta-furn" x="274" y="120" width="30" height="7" rx="2" />
      {/* the wireframe half: the digital twin showing through the left of the house */}
      <rect x="64" y="92" width="122" height="82" fill={`url(#${id}-grid)`} opacity="0.9" />
      <rect className="ta-wire" x="64" y="92" width="122" height="82" />
      <path className="ta-wire" d="M64 134 H186 M125 92 V174" />
      <rect className="ta-edge" x="180" y="62" width="2" height="112" filter={`url(#${id}-glow)`} />
      {/* roof tank and sensor */}
      <rect className="ta-tank" x="296" y="46" width="36" height="16" rx="5" />
      <path className="ta-level" d="M298 55 H330" />
      <path className="ta-wave" d="M326 44 q7 -7 14 0" /><path className="ta-wave ta-w2" d="M322 38 q11 -11 22 0" />
      <Node x={314} y={50} d={0.1} r={3} />
      {/* water line down the right wall to the sump under the lawn */}
      <path className="ta-pipe-base" d="M314 62 V184 H290" />
      <path className="ta-pipe" d="M314 62 V184 H290" />
      <rect className="ta-tank ta-amber" x="238" y="176" width="52" height="18" rx="4" />
      <circle className="ta-pump" cx="226" cy="185" r="6" />
      <Node x={264} y={185} d={0.8} r={3} />
      <Node x={236} y={106} d={0.5} /><Node x={300} y={106} d={1.1} /><Node x={110} y={118} d={0.3} />
    </svg>
  );
}

function Farm() {
  const id = "tfm";
  const towers = [88, 178, 268];
  return (
    <svg viewBox="0 0 400 200" aria-hidden="true" role="img">
      <Defs id={id} />
      <rect width="400" height="200" fill={`url(#${id}-sky)`} />
      <circle cx="60" cy="34" r="22" fill="#ffb347" opacity="0.16" />
      {/* campus buildings on the horizon */}
      <g className="ta-far">
        <rect x="214" y="84" width="34" height="28" /><rect x="252" y="92" width="26" height="20" /><rect x="282" y="80" width="22" height="32" />
        <path d="M0 112 Q60 96 120 108 T240 106" />
      </g>
      {[[220, 92], [228, 92], [220, 100], [228, 100], [258, 98], [288, 88], [288, 96]].map(([x, y], i) => <rect key={i} className="ta-lamp" x={x} y={y} width="4" height="4" style={{ "--d": `${i * 0.4}s` }} />)}
      {/* field: rows run away to the horizon */}
      <path className="ta-field" d="M0 112 H400 V200 H0z" />
      {Array.from({ length: 9 }, (_, k) => <path key={k} className="ta-row" d={`M${200 + (k - 4) * 6} 112 L${200 + (k - 4) * 50} 200`} />)}
      <path className="ta-wire" d="M0 112 H400" opacity="0.5" />
      {/* the pivot: a long boom on towers, spraying down */}
      <path className="ta-boom" d="M10 66 L390 62" />
      <path className="ta-boom ta-boom2" d="M10 70 L390 66" />
      {Array.from({ length: 19 }, (_, i) => <path key={i} className="ta-truss" d={`M${10 + i * 20} ${i % 2 ? 70 - i * 0.2 : 66 - i * 0.2} l10 ${i % 2 ? -4 : 4}`} />)}
      {towers.map((x) => (
        <g key={x}>
          <path className="ta-tower" d={`M${x} 66 L${x - 12} 124 M${x} 66 L${x + 12} 124 M${x - 6} 95 H${x + 6}`} />
          <circle className="ta-wheel" cx={x - 12} cy="126" r="3" /><circle className="ta-wheel" cx={x + 12} cy="126" r="3" />
        </g>
      ))}
      {[28, 48, 68, 118, 138, 158, 208, 228, 248, 298, 318, 338, 358].map((x, i) => (
        <g key={x}>
          <path className="ta-drop-line" d={`M${x} ${68 - x * 0.01} v10`} />
          <path className="ta-spray" d={`M${x} ${79 - x * 0.01} l-7 22 M${x} ${79 - x * 0.01} l7 22 M${x} ${79 - x * 0.01} v24`} style={{ "--d": `${(i % 5) * 0.25}s` }} />
        </g>
      ))}
      {/* overhead tank on a stand at the right, pump house at the left, radio and pipe between them */}
      <rect className="ta-tank" x="346" y="104" width="34" height="26" rx="6" />
      <path className="ta-level" d="M349 118 H377" />
      <path className="ta-tower" d="M350 130 L346 166 M376 130 L380 166 M363 130 V166" />
      <path className="ta-wave" d="M356 98 q7 -7 14 0" /><path className="ta-wave ta-w2" d="M352 92 q11 -11 22 0" />
      <Node x={363} y={112} d={0.2} r={3} />
      <rect className="ta-house" x="22" y="150" width="40" height="24" rx="2" /><path className="ta-roofline" d="M18 152 L42 136 L66 152z" />
      <rect fill="#f6d9a0" opacity="0.6" x="30" y="158" width="9" height="9" /><rect fill="#7a4a2d" x="46" y="158" width="9" height="16" />
      <Node x={42} y={146} d={0.7} r={3} />
      <path className="ta-pipe-base" d="M62 168 H363 V130" />
      <path className="ta-pipe" d="M62 168 H363 V130" />
      <circle className="ta-pump" cx="76" cy="168" r="6" />
      <path className="ta-wave ta-link" d="M48 144 Q200 70 356 102" />
    </svg>
  );
}

export default function TwinArt({ id }) {
  if (id === "apt") return <Apartment />;
  if (id === "home") return <House />;
  return <Farm />;
}
