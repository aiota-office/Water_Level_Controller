// Pictures drawn in code (no image downloads): soil layers, grass, concrete grain, pipe flow arrows, clouds, city windows, screens.
import * as THREE from "three";

const cache = {};
const once = (key, build) => (cache[key] ??= build());

function paint(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  return c;
}
function toTexture(canvas, { srgb = true, wrap = false, repeat = null } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
// the same "random" numbers every time, so the pictures never change between visits
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// Cut-away ground: top soil, clay, sand, gravel, with speckle and pebbles. 1024 x 256 maps onto the full ground width x depth.
export const soilTexture = () => once("soil", () => {
  const rand = rng(7);
  return toTexture(paint(1024, 256, (g, w, h) => {
    const layers = [[0, 0.14, "#46301f"], [0.14, 0.4, "#7b5b3b"], [0.4, 0.62, "#a98660"], [0.62, 0.82, "#8b8882"], [0.82, 1, "#6d6159"]];
    for (const [a, b, col] of layers) { g.fillStyle = col; g.fillRect(0, a * h, w, (b - a) * h + 1); }
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rand() < 0.5 ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.10)";
      g.beginPath(); g.arc(rand() * w, rand() * h, rand() * 2.2 + 0.4, 0, 7); g.fill();
    }
    for (let i = 0; i < 110; i++) {
      g.fillStyle = `rgba(${(90 + rand() * 70) | 0},${(85 + rand() * 60) | 0},${(75 + rand() * 55) | 0},0.9)`;
      const r = 3 + rand() * 7;
      g.beginPath(); g.ellipse(rand() * w, (0.45 + rand() * 0.5) * h, r * 1.3, r, rand() * 3, 0, 7); g.fill();
    }
  }));
});

export const grassTexture = () => once("grass", () => {
  const rand = rng(11);
  return toTexture(paint(512, 512, (g, w, h) => {
    g.fillStyle = "#6f9a52"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 14000; i++) {
      const l = 35 + rand() * 25;
      g.fillStyle = `hsla(${88 + rand() * 24},${40 + rand() * 20}%,${l}%,0.55)`;
      g.fillRect(rand() * w, rand() * h, 1.5, 3 + rand() * 4);
    }
  }), { wrap: true, repeat: [64, 3] });
});

// Fine grey grain: used as a bump map so walls and concrete are not perfectly smooth
export const grainTexture = () => once("grain", () => {
  const rand = rng(23);
  return toTexture(paint(256, 256, (g, w, h) => {
    g.fillStyle = "#808080"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = (rand() * 255) | 0; g.fillStyle = `rgba(${v},${v},${v},0.5)`;
      g.fillRect(rand() * w, rand() * h, 1 + rand() * 2, 1 + rand() * 2);
    }
  }), { srgb: false, wrap: true });
});

// A chevron that points up the length of a pipe (texture "up" = along the pipe). Animated to show the water moving.
export const flowTexture = () => once("flow", () => toTexture(paint(64, 128, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "rgba(255,255,255,0.0)"); grad.addColorStop(0.3, "rgba(255,255,255,0.95)"); grad.addColorStop(1, "rgba(160,225,255,0.55)");
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(w / 2, h * 0.1); g.lineTo(w * 0.95, h * 0.5); g.lineTo(w * 0.95, h * 0.68);
  g.lineTo(w / 2, h * 0.3); g.lineTo(w * 0.05, h * 0.68); g.lineTo(w * 0.05, h * 0.5);
  g.closePath(); g.fill();
}), { wrap: true }));

export const cloudTexture = () => once("cloud", () => toTexture(paint(256, 128, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  const blobs = [[0.3, 0.62, 0.22], [0.48, 0.45, 0.28], [0.68, 0.58, 0.24], [0.82, 0.68, 0.16], [0.16, 0.72, 0.14]];
  for (const [x, y, r] of blobs) {
    const grad = g.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
    grad.addColorStop(0, "rgba(255,255,255,0.95)"); grad.addColorStop(0.6, "rgba(255,255,255,0.55)"); grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }
})));

// Far-away city blocks: pale facade with a grid of windows, some lit
export const cityTexture = () => once("city", () => {
  const rand = rng(5);
  return toTexture(paint(128, 256, (g, w, h) => {
    g.fillStyle = "#d3e0ec"; g.fillRect(0, 0, w, h);
    for (let y = 8; y < h - 6; y += 14) for (let x = 8; x < w - 6; x += 16) {
      g.fillStyle = rand() < 0.16 ? "#f1e9cf" : "#aebfd0"; g.fillRect(x, y, 9, 8);
    }
  }), { wrap: true, repeat: [1.4, 3] });
});

// Small screens (control panel, pump controller): text and a level bar
export function drawScreen(canvas, { title, line1, line2, bar = null, tone = "#27d17f", bg = "#07202b" }) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = "rgba(255,255,255,0.06)"; for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  g.fillStyle = "#7fb7d6"; g.font = `bold ${Math.round(h * 0.16)}px "Segoe UI", Arial, sans-serif`; g.textBaseline = "top";
  g.fillText(title, w * 0.06, h * 0.08);
  g.fillStyle = tone; g.font = `bold ${Math.round(h * 0.26)}px "Segoe UI", Arial, sans-serif`;
  g.fillText(line1, w * 0.06, h * 0.30);
  if (line2) { g.fillStyle = "#cfe6f4"; g.font = `${Math.round(h * 0.15)}px "Segoe UI", Arial, sans-serif`; g.fillText(line2, w * 0.06, h * 0.62); }
  if (bar != null) {
    g.fillStyle = "rgba(255,255,255,0.14)"; g.fillRect(w * 0.06, h * 0.84, w * 0.88, h * 0.07);
    g.fillStyle = tone; g.fillRect(w * 0.06, h * 0.84, w * 0.88 * Math.max(0, Math.min(1, bar)), h * 0.07);
  }
}

// Window glass: sky reflected at the top, darker room below, and a soft diagonal glint
export const glassTexture = () => once("glass", () => toTexture(paint(64, 64, (g, w, h) => {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#8cc3ea"); grad.addColorStop(0.55, "#4f86b0"); grad.addColorStop(1, "#27506f");
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = "rgba(255,255,255,0.22)";
  g.beginPath(); g.moveTo(w * 0.15, 0); g.lineTo(w * 0.42, 0); g.lineTo(w * 0.05, h); g.lineTo(0, h); g.lineTo(0, h * 0.7); g.closePath(); g.fill();
})));
