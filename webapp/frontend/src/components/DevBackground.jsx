// Live background for the Developer login: a circuit board whose traces carry glowing pulses of data,
// with chips that blink as the pulses arrive. Plain 2D canvas, pauses when the tab is hidden,
// and draws one still frame for people who prefer reduced motion.
import { useEffect, useRef } from "react";

const GRID = 34;
const COLORS = ["#7a5ce0", "#39a7e0", "#22c58b"];

function rand(n) { return Math.floor(Math.random() * n); }

// A trace = an orthogonal path across the grid, ending in a pad
function makeTraces(cols, rows, count) {
  const traces = [];
  for (let t = 0; t < count; t++) {
    let x = rand(cols), y = rand(rows);
    const pts = [[x, y]];
    let dir = rand(4);
    const len = 6 + rand(14);
    for (let i = 0; i < len; i++) {
      if (Math.random() < 0.3) dir = (dir + (Math.random() < 0.5 ? 1 : 3)) % 4;
      const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][dir];
      const steps = 1 + rand(3);
      x = Math.max(0, Math.min(cols, x + dx * steps));
      y = Math.max(0, Math.min(rows, y + dy * steps));
      pts.push([x, y]);
    }
    let length = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const l = Math.abs(pts[i][0] - pts[i - 1][0]) + Math.abs(pts[i][1] - pts[i - 1][1]);
      segs.push(l);
      length += l;
    }
    traces.push({ pts, segs, length, color: COLORS[t % COLORS.length], speed: 0.04 + Math.random() * 0.06, pos: Math.random(), glow: 0 });
  }
  return traces;
}

function pointAt(tr, frac) {
  let d = frac * tr.length;
  for (let i = 0; i < tr.segs.length; i++) {
    if (d <= tr.segs[i] || i === tr.segs.length - 1) {
      const [x0, y0] = tr.pts[i], [x1, y1] = tr.pts[i + 1];
      const k = tr.segs[i] ? Math.min(1, d / tr.segs[i]) : 0;
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
    d -= tr.segs[i];
  }
  return tr.pts[tr.pts.length - 1];
}

export default function DevBackground() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let traces = [], chips = [], raf = 0, last = performance.now(), w = 0, h = 0;

    function setup() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.ceil(w / GRID), rows = Math.ceil(h / GRID);
      traces = makeTraces(cols, rows, Math.round((cols * rows) / 22));
      chips = Array.from({ length: Math.max(3, Math.round((w * h) / 160000)) }, () => ({
        x: rand(cols - 3) + 1, y: rand(rows - 2) + 1, w: 2 + rand(2), h: 1 + rand(2), blink: 0,
      }));
    }

    function draw(dt) {
      ctx.clearRect(0, 0, w, h);
      // traces
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const tr of traces) {
        ctx.strokeStyle = tr.color;
        ctx.globalAlpha = 0.1 + tr.glow * 0.35;
        ctx.beginPath();
        tr.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * GRID, y * GRID) : ctx.moveTo(x * GRID, y * GRID)));
        ctx.stroke();
        const [ex, ey] = tr.pts[tr.pts.length - 1];
        ctx.globalAlpha = 0.25 + tr.glow * 0.6;
        ctx.beginPath();
        ctx.arc(ex * GRID, ey * GRID, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = tr.color;
        ctx.fill();
        tr.glow = Math.max(0, tr.glow - dt * 0.8);
      }
      // chips
      for (const c of chips) {
        ctx.globalAlpha = 0.18 + c.blink * 0.4;
        ctx.strokeStyle = "#7a5ce0";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(c.x * GRID, c.y * GRID, c.w * GRID, c.h * GRID);
        ctx.globalAlpha = 0.05 + c.blink * 0.15;
        ctx.fillStyle = "#7a5ce0";
        ctx.fillRect(c.x * GRID, c.y * GRID, c.w * GRID, c.h * GRID);
        c.blink = Math.max(0, c.blink - dt * 1.2);
        if (Math.random() < dt * 0.15) c.blink = 1;
      }
      // pulses travelling along the traces
      for (const tr of traces) {
        tr.pos += (dt * tr.speed * 20) / tr.length;
        if (tr.pos >= 1) { tr.pos = 0; tr.glow = 1; }
        const [px, py] = pointAt(tr, tr.pos);
        const g = ctx.createRadialGradient(px * GRID, py * GRID, 0, px * GRID, py * GRID, 9);
        g.addColorStop(0, tr.color);
        g.addColorStop(1, "transparent");
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px * GRID, py * GRID, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(dt);
      raf = requestAnimationFrame(loop);
    }
    function onVis() {
      cancelAnimationFrame(raf);
      if (!document.hidden && !still) { last = performance.now(); raf = requestAnimationFrame(loop); }
    }
    function onResize() { setup(); if (still) draw(0); }

    setup();
    if (still) draw(0); else raf = requestAnimationFrame(loop);
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return <canvas ref={ref} className="dev-bg" aria-hidden="true" />;
}
