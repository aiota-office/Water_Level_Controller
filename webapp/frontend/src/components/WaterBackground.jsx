// A live water background for the Owner pages: drifting coloured light, light rays from the surface, bubbles rising
// and three layers of waves rolling along the bottom. Pure CSS (see styles-water-bg.css); it sits behind everything.
// To remove it: delete the <WaterBackground /> line in RoleLayout.jsx.
const WAVE = "M0 50 Q150 0 300 50 T600 50 T900 50 T1200 50 V100 H0 Z";   // two repeats of one wave, so it can slide forever

export default function WaterBackground() {
  return (
    <div className="wbg" aria-hidden="true">
      <i className="blob b1" /><i className="blob b2" /><i className="blob b3" />
      <i className="ray r1" /><i className="ray r2" /><i className="ray r3" />
      {Array.from({ length: 22 }, (_, i) => (
        <span key={i} className="bubble" style={{ "--x": `${(i * 37 + 9) % 100}%`, "--s": `${5 + ((i * 7) % 17)}px`, "--d": `${11 + ((i * 5) % 11)}s`, "--t": `${-((i * 3) % 19)}s` }} />
      ))}
      {["w1", "w2", "w3"].map((c) => (
        <div key={c} className={`wave ${c}`}>
          <svg viewBox="0 0 1200 100" preserveAspectRatio="none"><path d={WAVE} /></svg>
        </div>
      ))}
    </div>
  );
}
