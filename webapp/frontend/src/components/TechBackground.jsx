// Live background for the Technician login: a site blueprint. Pipelines carry water droplets between
// tanks that fill and drain, sensor nodes send LoRa pings, and a few gears turn. Plain 2D canvas,
// pauses when the tab is hidden, one still frame for people who prefer reduced motion.
import { useEffect, useRef } from "react";

const GRID = 40;
const GREEN = "#22a55b", TEAL = "#1fb8a6", WATER = "#39a7e0", AMBER = "#f0a43a";
const rand = (n) => Math.floor(Math.random() * n);

function makePipe(cols, rows) {
  let x = rand(cols), y = rand(rows);
  const pts = [[x, y]];
  let horiz = Math.random() < 0.5;
  for (let i = 0, n = 3 + rand(4); i < n; i++) {
    const step = (2 + rand(6)) * (Math.random() < 0.5 ? -1 : 1);
    if (horiz) x = Math.max(0, Math.min(cols, x + step)); else y = Math.max(0, Math.min(rows, y + step));
    pts.push([x, y]);
    horiz = !horiz;
  }
  const segs = pts.slice(1).map((p, i) => Math.abs(p[0] - pts[i][0]) + Math.abs(p[1] - pts[i][1]));
  const length = segs.reduce((a, b) => a + b, 0) || 1;
  const drops = Array.from({ length: 2 + rand(3) }, () => Math.random());
  return { pts, segs, length, drops, speed: 0.6 + Math.random() * 0.8, color: Math.random() < 0.7 ? WATER : TEAL };
}

function pointAt(p, frac) {
  let d = frac * p.length;
  for (let i = 0; i < p.segs.length; i++) {
    if (d <= p.segs[i] || i === p.segs.length - 1) {
      const [x0, y0] = p.pts[i], [x1, y1] = p.pts[i + 1];
      const k = p.segs[i] ? Math.min(1, d / p.segs[i]) : 0;
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
    d -= p.segs[i];
  }
  return p.pts[p.pts.length - 1];
}

function gearPath(ctx, r, teeth) {
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const a0 = (i / (teeth * 2)) * Math.PI * 2, a1 = ((i + 1) / (teeth * 2)) * Math.PI * 2;
    const rr = i % 2 ? r * 0.78 : r;
    ctx.arc(0, 0, rr, a0, a1);
  }
  ctx.closePath();
}

export default function TechBackground() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let pipes = [], nodes = [], gears = [], tanks = [], raf = 0, last = performance.now(), w = 0, h = 0, t = 0;

    function setup() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.ceil(w / GRID), rows = Math.ceil(h / GRID);
      const area = (w * h) / 100000;
      pipes = Array.from({ length: Math.max(5, Math.round(area * 0.9)) }, () => makePipe(cols, rows));
      nodes = Array.from({ length: Math.max(3, Math.round(area * 0.35)) }, () => ({ x: rand(cols) * GRID, y: rand(rows) * GRID, phase: Math.random() * 3 }));
      gears = Array.from({ length: Math.max(2, Math.round(area * 0.18)) }, () => ({ x: Math.random() * w, y: Math.random() * h, r: 18 + rand(26), teeth: 8 + rand(5), spin: (Math.random() < 0.5 ? -1 : 1) * (0.15 + Math.random() * 0.25), a: Math.random() * 6 }));
      tanks = Array.from({ length: Math.max(2, Math.round(area * 0.15)) }, () => ({ x: Math.random() * (w - 60), y: Math.random() * (h - 90), wd: 40 + rand(24), ht: 56 + rand(30), phase: Math.random() * 6, speed: 0.12 + Math.random() * 0.15 }));
    }

    function draw(dt) {
      t += dt;
      ctx.clearRect(0, 0, w, h);

      // blueprint grid with stronger lines every 5 cells
      ctx.lineWidth = 1;
      for (let x = 0, i = 0; x <= w; x += GRID, i++) {
        ctx.strokeStyle = GREEN; ctx.globalAlpha = i % 5 ? 0.035 : 0.08;
        ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke();
      }
      for (let y = 0, i = 0; y <= h; y += GRID, i++) {
        ctx.strokeStyle = GREEN; ctx.globalAlpha = i % 5 ? 0.035 : 0.08;
        ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke();
      }

      // tanks filling and draining
      for (const k of tanks) {
        const lvl = 0.5 + 0.4 * Math.sin(t * k.speed + k.phase);
        ctx.globalAlpha = 0.16; ctx.strokeStyle = TEAL; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(k.x, k.y, k.wd, k.ht, 6); ctx.stroke();
        const wh = (k.ht - 4) * lvl;
        ctx.globalAlpha = 0.12; ctx.fillStyle = WATER;
        ctx.beginPath();
        ctx.moveTo(k.x + 2, k.y + k.ht - 2);
        for (let x = 0; x <= k.wd - 4; x += 4) ctx.lineTo(k.x + 2 + x, k.y + k.ht - 2 - wh + Math.sin(t * 2 + x * 0.3 + k.phase) * 1.5);
        ctx.lineTo(k.x + k.wd - 2, k.y + k.ht - 2);
        ctx.closePath(); ctx.fill();
      }

      // pipes and flowing droplets
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const p of pipes) {
        ctx.globalAlpha = 0.1; ctx.strokeStyle = p.color; ctx.lineWidth = 6;
        ctx.beginPath(); p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * GRID, y * GRID) : ctx.moveTo(x * GRID, y * GRID))); ctx.stroke();
        ctx.globalAlpha = 0.16; ctx.lineWidth = 1.2; ctx.stroke();
        // joints
        ctx.globalAlpha = 0.22; ctx.fillStyle = p.color;
        for (const [x, y] of p.pts) { ctx.beginPath(); ctx.arc(x * GRID, y * GRID, 3.5, 0, Math.PI * 2); ctx.fill(); }
        for (let i = 0; i < p.drops.length; i++) {
          p.drops[i] = (p.drops[i] + (dt * p.speed) / p.length) % 1;
          const [px, py] = pointAt(p, p.drops[i]);
          const g = ctx.createRadialGradient(px * GRID, py * GRID, 0, px * GRID, py * GRID, 7);
          g.addColorStop(0, p.color); g.addColorStop(1, "transparent");
          ctx.globalAlpha = 0.9; ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(px * GRID, py * GRID, 7, 0, Math.PI * 2); ctx.fill();
        }
      }

      // LoRa pings from sensor nodes
      for (const n of nodes) {
        const k = ((t * 0.45 + n.phase) % 2.2) / 2.2;
        for (let r = 0; r < 2; r++) {
          const kk = (k + r * 0.5) % 1;
          ctx.globalAlpha = 0.35 * (1 - kk); ctx.strokeStyle = GREEN; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(n.x, n.y, 6 + kk * 46, -Math.PI * 0.85, -Math.PI * 0.15); ctx.stroke();
        }
        ctx.globalAlpha = 0.5; ctx.fillStyle = GREEN;
        ctx.fillRect(n.x - 5, n.y - 4, 10, 8);
        ctx.globalAlpha = 0.9; ctx.fillStyle = Math.sin(t * 3 + n.phase * 4) > 0.6 ? AMBER : GREEN;
        ctx.beginPath(); ctx.arc(n.x + 2, n.y - 1, 1.6, 0, Math.PI * 2); ctx.fill();
      }

      // gears
      for (const gr of gears) {
        gr.a += dt * gr.spin;
        ctx.save(); ctx.translate(gr.x, gr.y); ctx.rotate(gr.a);
        ctx.globalAlpha = 0.09; ctx.strokeStyle = GREEN; ctx.lineWidth = 2;
        gearPath(ctx, gr.r, gr.teeth); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, gr.r * 0.3, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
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
  return <canvas ref={ref} className="tech-bg" aria-hidden="true" />;
}
