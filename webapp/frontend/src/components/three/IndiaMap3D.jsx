// Home page: India as a solid 3D slab. Installations rise from it as glowing pins, joined by arcs that grow outward from the first city.
// The map tilts back like a model on a table and sways slowly; moving the pointer over it turns it a little more.
// The story itself (which cities are live, how far along) comes from IndiaImpact through the `live` ref, so this canvas never re-renders.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { INDIA } from "../../lib/indiaMap.js";
import { litAt, parentsOf } from "../../lib/indiaNetwork.js";
import { useTheme } from "../../theme.js";

const W = INDIA.width, H = INDIA.height, CX = W / 2, CY = H / 2;
const DEPTH = 7, BEVEL = 0.9, TOP = DEPTH + BEVEL;            // slab thickness; z of its top surface
const TILT = -0.56;                                            // how far the map leans back (radians)
const SPIN = 0.27;                                            // the furthest it sways to either side (radians), used to fit the view
const lowMemory = typeof navigator !== "undefined" && navigator.deviceMemory > 0 && navigator.deviceMemory <= 2;   // only Chrome on Android reports this
const pinHeight = (i) => 8 + ((i * 7) % 5) * 2.4;
const FADE = 900, POP = 650, DRAW = 900;                       // milliseconds
const N = INDIA.cities.length;
const TUBE_SEG = 28, TUBE_RAD = 5;

// Colours for each theme. Light: a soft pastel model with blue sides. Dark: a steel-blue model that stands out from the dark card, with glowing edges.
const PALETTE = {
  light: {
    base: "#ffffff", saffron: "#ffc27a", green: "#9edbb0", mixS: 0.8, mixG: 0.8, bandS: [0.6, 0.7], bandG: [0.3, 0.4], side: "#8fc0e4", dots: "rgba(30, 100, 150, 0.16)", dotGlow: 0,
    state: "#5a8db5", stateOpacity: 0.75,
    edge: "#2c84bb", edgeOpacity: 0.95, beam: "#0b6fc2", link: "#0b6fc2", head: "#0b6fc2", headEmissive: "#0b6fc2", headGlow: 0.6,
    glow: "#2aa6e6", glowOpacity: 0.55, additive: false, ring: "#0f86d0", ground: "rgba(16, 84, 134, 0.2)",
    ambient: 1.25, key: 2.1, fill: 0.5,
  },
  dark: {
    base: "#5b8fb6", saffron: "#ff9a3c", green: "#34c070", mixS: 0.82, mixG: 0.8, bandS: [0.6, 0.68], bandG: [0.31, 0.39], side: "#1b4260", dots: "rgba(150, 235, 255, 0.55)", dotGlow: 0.4,
    state: "#aaf0ff", stateOpacity: 0.45,
    edge: "#62deff", edgeOpacity: 1, beam: "#62deff", link: "#62deff", head: "#ffffff", headEmissive: "#52d4ff", headGlow: 1.1,
    glow: "#4bd0ff", glowOpacity: 0.7, additive: true, ring: "#62deff", ground: "rgba(76, 208, 255, 0.2)",
    ambient: 1.0, key: 1.35, fill: 0.7,
  },
};

const easeOutBack = (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);

// India's outline from the SVG path, centred, north up
let SHAPES;
function shapes() {
  if (SHAPES) return SHAPES;
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${INDIA.path}"/></svg>`);
  const flip = (pts) => pts.map((p) => new THREE.Vector2(p.x - CX, CY - p.y));
  SHAPES = data.paths.flatMap((path) => SVGLoader.createShapes(path)).map((s) => {
    const { shape, holes } = s.extractPoints(1);
    const out = new THREE.Shape(flip(shape));
    holes.forEach((h) => out.holes.push(new THREE.Path(flip(h))));
    return out;
  });
  return SHAPES;
}

// The slab
function buildLand() {
  return new THREE.ExtrudeGeometry(shapes(), { depth: DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelSegments: 2, curveSegments: 1 });
}

// A thin line along the top edge of the country
function buildEdge() {
  const pts = [];
  shapes().forEach((s) => {
    const { shape, holes } = s.extractPoints(1);
    [shape, ...holes].forEach((ring) => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        pts.push(a.x, a.y, TOP + 0.12, b.x, b.y, TOP + 0.12);
      }
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

// The internal state and union-territory borders, as thin lines just above the top surface
function buildStates() {
  const pts = [];
  INDIA.states.split("M").forEach((seg) => {
    if (!seg) return;
    const xy = seg.split("L").map((s) => s.trim().split(/\s+/).map(Number));
    for (let i = 0; i < xy.length - 1; i++) pts.push(xy[i][0] - CX, CY - xy[i][1], TOP + 0.1, xy[i + 1][0] - CX, CY - xy[i + 1][1], TOP + 0.1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

// Small canvas pictures used as textures: the painted land, a soft round glow, a soft shadow
const TEX_W = 1024, TEX_H = Math.round((1024 * H) / W);
function landTexture(pal) {
  const c = document.createElement("canvas"); c.width = TEX_W; c.height = TEX_H;
  const x = c.getContext("2d");
  const base = new THREE.Color(pal.base);
  const sa = base.clone().lerp(new THREE.Color(pal.saffron), pal.mixS), gr = base.clone().lerp(new THREE.Color(pal.green), pal.mixG);
  const css = (col) => "#" + col.getHexString(THREE.SRGBColorSpace);
  const [s0, s1] = pal.bandS, [g0, g1] = pal.bandG;        // from the south (0) to the north (1); the canvas runs the other way
  const grad = x.createLinearGradient(0, 0, 0, TEX_H);
  grad.addColorStop(0, css(sa)); grad.addColorStop(1 - s1, css(sa)); grad.addColorStop(1 - s0, css(base));
  grad.addColorStop(1 - g1, css(base)); grad.addColorStop(1 - g0, css(gr)); grad.addColorStop(1, css(gr));
  x.fillStyle = grad; x.fillRect(0, 0, TEX_W, TEX_H);
  x.fillStyle = pal.dots;
  const k = TEX_W / W, step = 6.5 * k;
  for (let gy = 3.25 * k; gy < TEX_H; gy += step) for (let gx = 3.25 * k; gx < TEX_W; gx += step) { x.beginPath(); x.arc(gx, gy, 1.25 * k, 0, Math.PI * 2); x.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.repeat.set(1 / W, 1 / H); t.offset.set(CX / W, CY / H);   // top-face coordinates (x, y in map units, centred) to 0..1
  return t;
}
function glowTexture(rgba) {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,0.35)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function groundTexture(rgba) {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, rgba); g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function Land({ pal, theme }) {
  const geo = useMemo(buildLand, []);
  const edge = useMemo(buildEdge, []);
  const states = useMemo(buildStates, []);
  const stuff = useMemo(() => {
    const tex = landTexture(pal);
    const cap = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.05,
      ...(pal.dotGlow ? { emissive: new THREE.Color("#ffffff"), emissiveMap: tex, emissiveIntensity: pal.dotGlow } : {}) });
    const side = new THREE.MeshStandardMaterial({ color: pal.side, roughness: 0.75, metalness: 0.05 });
    const line = new THREE.LineBasicMaterial({ color: pal.edge, transparent: true, opacity: pal.edgeOpacity });
    const stateLine = new THREE.LineBasicMaterial({ color: pal.state, transparent: true, opacity: pal.stateOpacity });
    const ground = groundTexture(pal.ground);
    return { tex, cap, side, line, stateLine, ground };
  }, [theme]);                                                     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => Object.values(stuff).forEach((o) => o?.dispose?.()), [stuff]);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => edge.dispose(), [edge]);
  useEffect(() => () => states.dispose(), [states]);
  return (
    <>
      <mesh position={[0, -6, -12]} renderOrder={-1}>
        <planeGeometry args={[320, 320]} />
        <meshBasicMaterial map={stuff.ground} transparent depthWrite={false} />
      </mesh>
      <mesh geometry={geo} material={[stuff.cap, stuff.side]} />
      <lineSegments geometry={states} material={stuff.stateLine} />
      <lineSegments geometry={edge} material={stuff.line} />
    </>
  );
}

// The pins, the rings that ripple out of them and the arcs between them
function Network({ live, pal, theme, reduced }) {
  const cities = INDIA.cities;
  const parents = useMemo(() => parentsOf(cities), [cities]);
  const heights = useMemo(() => cities.map((_, i) => pinHeight(i)), [cities]);
  const pins = useRef([]), rings = useRef([]), heads = useRef([]), tubes = useRef([]);
  const litTime = useRef(new Array(N).fill(null));
  const fadeFrom = useRef(null);

  const mats = useMemo(() => {
    const glowTex = glowTexture();
    return {
      glowTex,
      beam: new THREE.MeshBasicMaterial({ color: pal.beam, transparent: true, opacity: 0.55, depthWrite: false }),
      head: new THREE.MeshStandardMaterial({ color: pal.head, emissive: pal.headEmissive, emissiveIntensity: pal.headGlow, transparent: true, roughness: 0.35 }),
      hot: new THREE.MeshStandardMaterial({ color: "#ffd699", emissive: "#ff9a1f", emissiveIntensity: 1.2, transparent: true, roughness: 0.35 }),
      link: new THREE.MeshBasicMaterial({ color: pal.link, transparent: true, opacity: 0.8, depthWrite: false }),
      glow: new THREE.MeshBasicMaterial({ map: glowTex, color: pal.glow, transparent: true, opacity: pal.glowOpacity, depthWrite: false,
        blending: pal.additive ? THREE.AdditiveBlending : THREE.NormalBlending }),
      rings: cities.map(() => new THREE.MeshBasicMaterial({ color: pal.ring, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })),
    };
  }, [theme]);                                                     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { const { rings: r, ...rest } = mats; [...Object.values(rest), ...r].forEach((m) => m.dispose()); }, [mats]);

  const links = useMemo(() => cities.map((c, i) => {
    const p = parents[i];
    if (!p) return null;
    const a = cities[p.from];
    const A = new THREE.Vector3(a.x - CX, CY - a.y, TOP + 1.2), B = new THREE.Vector3(c.x - CX, CY - c.y, TOP + 1.2);
    const M = A.clone().add(B).multiplyScalar(0.5); M.z = TOP + 4 + Math.min(34, p.dist * 0.26);
    return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(A, M, B), TUBE_SEG, 0.42, TUBE_RAD, false);
  }), [cities, parents]);
  useEffect(() => () => links.forEach((g) => g?.dispose()), [links]);

  useFrame((state) => {
    const now = state.clock.elapsedTime * 1000;
    const { p, fading, done } = live.current;
    let f = 1;
    if (fading) { fadeFrom.current ??= now; f = Math.max(0, 1 - (now - fadeFrom.current) / FADE); } else fadeFrom.current = null;
    let newest = -1;
    for (let i = 0; i < N; i++) {
      const on = p >= litAt(i, N);
      if (on && litTime.current[i] == null) litTime.current[i] = now;
      if (!on) litTime.current[i] = null;
      if (on) newest = i;
    }
    mats.beam.opacity = 0.55 * f; mats.head.opacity = f; mats.hot.opacity = f; mats.link.opacity = 0.8 * f; mats.glow.opacity = pal.glowOpacity * f;
    for (let i = 0; i < N; i++) {
      const t0 = litTime.current[i], pin = pins.current[i], tube = tubes.current[i];
      if (t0 == null || f <= 0) { if (pin) pin.visible = false; if (tube) tube.visible = false; continue; }
      const age = now - t0;
      if (pin) {
        pin.visible = true;
        pin.scale.setScalar(Math.max(0.001, age >= POP ? 1 : easeOutBack(age / POP)));
        const hot = i === newest && !done;
        heads.current[i].material = hot ? mats.hot : mats.head;
        const period = hot ? 1.1 : 2.4, r = reduced ? 0.4 : ((now / 1000 + i * 0.37) % period) / period;
        rings.current[i].scale.setScalar(1 + 3.6 * r);
        const rm = mats.rings[i]; rm.opacity = (reduced ? 0.35 : 0.8 * (1 - r)) * f; rm.color.set(hot ? "#ffb347" : pal.ring);
      }
      if (tube) {
        const k = Math.min(1, Math.max(0, (age - 80) / DRAW));
        tube.geometry.setDrawRange(0, Math.round(k * TUBE_SEG) * TUBE_RAD * 6);
        tube.visible = k > 0;
      }
    }
  });

  return (
    <>
      {cities.map((c, i) => (
        <group key={c.name} ref={(g) => { pins.current[i] = g; }} position={[c.x - CX, CY - c.y, TOP]} visible={false}>
          <mesh material={mats.glow} position={[0, 0, 0.3]}><planeGeometry args={[22, 22]} /></mesh>
          <mesh ref={(m) => { rings.current[i] = m; }} material={mats.rings[i]} position={[0, 0, 0.4]}><ringGeometry args={[1.5, 2.1, 32]} /></mesh>
          <mesh material={mats.beam} position={[0, 0, heights[i] / 2]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.5, 0.5, heights[i], 8, 1, true]} /></mesh>
          <mesh ref={(m) => { heads.current[i] = m; }} material={mats.head} position={[0, 0, heights[i]]}><sphereGeometry args={[2.8, 18, 12]} /></mesh>
        </group>
      ))}
      {links.map((g, i) => g && <mesh key={`l${i}`} ref={(m) => { tubes.current[i] = m; }} geometry={g} material={mats.link} visible={false} />)}
    </>
  );
}

// Tilt and slow sway; the pointer adds a little more turn
function Rig({ aim, reduced, children }) {
  const outer = useRef(), inner = useRef();
  const cur = useRef({ x: 0, y: 0 });
  useFrame((state, dt) => {
    const s = cur.current;
    s.x = THREE.MathUtils.damp(s.x, aim.current.x, 3, dt); s.y = THREE.MathUtils.damp(s.y, aim.current.y, 3, dt);
    const sway = reduced ? 0 : Math.sin(state.clock.elapsedTime * 0.42) * 0.2;
    outer.current.rotation.x = TILT + s.y * 0.05;
    inner.current.rotation.z = sway + s.x * 0.08;
  });
  return <group ref={outer}><group ref={inner}>{children}</group></group>;
}

// The points that must stay in view: the outline, the top of every pin and the peak of every arc
function fitPoints() {
  const pts = [];
  shapes().forEach((s) => s.extractPoints(1).shape.forEach((p, i) => { if (i % 4 === 0) pts.push([p.x, p.y, TOP]); }));
  const parents = parentsOf(INDIA.cities);
  INDIA.cities.forEach((c, i) => {
    pts.push([c.x - CX, CY - c.y, TOP + pinHeight(i) + 3]);
    const p = parents[i];
    if (p) { const a = INDIA.cities[p.from]; pts.push([(a.x + c.x) / 2 - CX, CY - (a.y + c.y) / 2, 0.5 * (TOP + 1.2) + 0.5 * (TOP + 4 + Math.min(34, p.dist * 0.26)) + 0.5]); }
  });
  return pts;
}

// Keep the whole map in view whatever the shape of the card, at the furthest it ever sways
function FitCamera() {
  const { camera, size } = useThree();
  const pts = useMemo(fitPoints, []);
  useEffect(() => {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const a = size.width / Math.max(1, size.height);
    const ct = Math.cos(TILT), st = Math.sin(TILT);
    const rot = [];
    for (const s of [-SPIN, 0, SPIN]) {
      const cs = Math.cos(s), ss = Math.sin(s);
      for (const [x, y, z] of pts) { const x1 = x * cs - y * ss, y1 = x * ss + y * cs; rot.push([x1, y1 * ct - z * st, y1 * st + z * ct]); }
    }
    let lo = Infinity, hi = -Infinity;
    rot.forEach((p) => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); });
    const cy = (lo + hi) / 2;
    let d = 0;
    rot.forEach(([x, y, z]) => { d = Math.max(d, z + Math.max(Math.abs(x) / (t * a), Math.abs(y - cy) / t)); });
    camera.position.set(0, cy, d * 1.04);
    camera.lookAt(0, cy, 0);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, pts]);
  return null;
}

function IndiaMap3D({ live }) {
  const theme = useTheme();
  const pal = PALETTE[theme];
  const box = useRef(null);
  const aim = useRef({ x: 0, y: 0 });
  const [visible, setVisible] = useState(true);               // stop drawing while the map is scrolled out of view
  const [ready, setReady] = useState(false);
  const reduced = useMemo(() => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, []);
  useEffect(() => {
    const el = box.current;
    if (!el || !("IntersectionObserver" in window)) return undefined;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const point = (e) => {
    const r = box.current.getBoundingClientRect();
    aim.current = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: ((e.clientY - r.top) / r.height) * 2 - 1 };
  };
  return (
    <div ref={box} className="in-canvas" onPointerMove={reduced ? undefined : point} onPointerLeave={() => { aim.current = { x: 0, y: 0 }; }}>
      {!ready && <div className="scene-loading" aria-hidden="true"><span className="scene-spin" />Loading 3D map…</div>}
      <Canvas flat dpr={[1, lowMemory ? 1 : 2]} frameloop={visible ? "always" : "never"} camera={{ fov: 20, near: 10, far: 4000, position: [0, 0, 900] }}
        gl={{ alpha: true, antialias: true }}
        onCreated={({ gl }) => { gl.domElement.style.touchAction = "pan-y"; requestAnimationFrame(() => setReady(true)); }}>
        <FitCamera />
        <ambientLight intensity={pal.ambient} />
        <directionalLight position={[-120, 160, 260]} intensity={pal.key} />
        <directionalLight position={[160, -80, 120]} intensity={pal.fill} />
        <Rig aim={aim} reduced={reduced}>
          <Land pal={pal} theme={theme} />
          <Network live={live} pal={pal} theme={theme} reduced={reduced} />
        </Rig>
      </Canvas>
    </div>
  );
}

export default memo(IndiaMap3D);
