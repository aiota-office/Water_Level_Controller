// The apartment block (real windows and balconies), its roof, and the pump room wall with the control panel and pump controller.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { RoundedBox, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { drawScreen, glassTexture, grainTexture } from "./textures.js";
import { SITE } from "./layout.js";

const B = SITE.building;
const W = B.x1 - B.x0, D = B.z1 - B.z0, H = B.floors * B.fh;
const bay = W / 4;

// many identical parts in one draw call; each transform: { p: [x,y,z], ry }
function Many({ items, children }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const m = ref.current, d = new THREE.Object3D();
    items.forEach((t, i) => { d.position.set(...t.p); d.rotation.set(0, t.ry || 0, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix); });
    m.instanceMatrix.needsUpdate = true;
  }, [items]);
  return <instancedMesh ref={ref} args={[undefined, undefined, items.length]} frustumCulled={false}>{children}</instancedMesh>;
}

// window centres on the three visible faces, each pushed out along the wall's normal by `out`
function windowItems(out) {
  const items = [];
  const y = (f) => f * B.fh + (f === 0 ? 0.86 : 0.74);
  for (let f = 0; f < B.floors; f++) {
    for (let i = 0; i < 4; i++) {
      if (f === 0 && i >= 1) continue;                      // ground floor: window, door, then the pump-room wall
      items.push({ p: [B.x0 + (i + 0.5) * bay, y(f), B.z1 + out], ry: 0 });
    }
    for (let j = 0; j < 3; j++) {
      const cz = B.z0 + (j + 0.5) * (D / 3);
      items.push({ p: [B.x1 + out, y(f), cz], ry: Math.PI / 2 });
      items.push({ p: [B.x0 - out, y(f), cz], ry: -Math.PI / 2 });
    }
  }
  return items;
}

function balconyItems(dy, dz) {
  const items = [];
  for (let f = 1; f < B.floors; f++) for (const i of [1, 3]) items.push({ p: [B.x0 + (i + 0.5) * bay, f * B.fh + dy, B.z1 + dz], ry: 0 });
  return items;
}

function Screen({ size, position, spec }) {
  const canvas = useMemo(() => { const c = document.createElement("canvas"); c.width = 256; c.height = Math.round(256 * size[1] / size[0]); return c; }, [size]);
  const tex = useMemo(() => { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; return t; }, [canvas]);
  const key = JSON.stringify(spec);
  useEffect(() => { drawScreen(canvas, spec); tex.needsUpdate = true; }, [canvas, tex, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <mesh position={position}><planeGeometry args={size} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>;
}

const Lamp = ({ position, color, lit }) => (
  <mesh position={position} rotation-x={Math.PI / 2}>
    <cylinderGeometry args={[0.022, 0.022, 0.02, 16]} />
    <meshStandardMaterial color={lit ? color : "#2a2f35"} emissive={color} emissiveIntensity={lit ? 2.2 : 0} toneMapped={false} roughness={0.3} />
  </mesh>
);

function ControlPanel({ x, motorOn, overhead, ground }) {
  const [plate] = useTexture(["/brand/jalota-wordmark.png"]);
  const z = B.z1 + 0.04 + 0.12;
  const pct = (v) => (v == null || v < 0 ? "--" : `${Math.round(v)}%`);
  return (
    <group position={[x, 0.66, z]}>
      <RoundedBox args={[0.8, 0.92, 0.24]} radius={0.015} smoothness={3} castShadow receiveShadow>
        <meshStandardMaterial color="#d9dde1" roughness={0.45} metalness={0.25} />
      </RoundedBox>
      <mesh position={[0, 0.03, 0.123]}><boxGeometry args={[0.74, 0.84, 0.006]} /><meshStandardMaterial color="#ced3d8" roughness={0.5} metalness={0.2} /></mesh>
      <mesh position={[0, 0.03, 0.127]}><boxGeometry args={[0.004, 0.84, 0.004]} /><meshStandardMaterial color="#6e777f" /></mesh>
      <mesh position={[0.27, 0.0, 0.135]}><boxGeometry args={[0.025, 0.14, 0.03]} /><meshStandardMaterial color="#3b434a" roughness={0.4} metalness={0.5} /></mesh>
      {/* name plate and display */}
      <mesh position={[0, 0.37, 0.13]}><planeGeometry args={[0.46, 0.062]} /><meshStandardMaterial map={plate} transparent roughness={0.5} /></mesh>
      <Screen size={[0.5, 0.21]} position={[-0.0, 0.2, 0.133]} spec={{ title: "PUMP PANEL", line1: motorOn ? "MOTOR ON" : "MOTOR OFF", line2: `OH ${pct(overhead)}   UG ${pct(ground)}`, tone: motorOn ? "#27d17f" : "#ff8a5c" }} />
      <Lamp position={[-0.22, 0.02, 0.13]} color="#35e08a" lit={motorOn} />
      <Lamp position={[-0.11, 0.02, 0.13]} color="#ffb02e" lit={false} />
      <Lamp position={[0, 0.02, 0.13]} color="#ff4d3d" lit={!motorOn} />
      {[-0.2, 0, 0.2].map((bx) => (<mesh key={bx} position={[bx, -0.12, 0.13]} rotation-x={Math.PI / 2}><cylinderGeometry args={[0.032, 0.032, 0.025, 20]} /><meshStandardMaterial color={bx === 0 ? "#2f8f4f" : bx < 0 ? "#2f8f4f" : "#b3382c"} roughness={0.4} /></mesh>))}
      {Array.from({ length: 6 }, (_, i) => (<mesh key={i} position={[0, -0.3 - i * 0.022, 0.127]}><boxGeometry args={[0.4, 0.008, 0.004]} /><meshStandardMaterial color="#59616a" /></mesh>))}
      {[-0.2, 0, 0.2].map((gx) => (<mesh key={gx} position={[gx, -0.5, 0.0]}><cylinderGeometry args={[0.028, 0.028, 0.1, 12]} /><meshStandardMaterial color="#1a1f24" roughness={0.6} /></mesh>))}
    </group>
  );
}

function PumpController({ x, motorOn, overhead }) {
  const [word] = useTexture(["/brand/jalota-wordmark-dark.png"]);
  const z = B.z1 + 0.04 + 0.09;
  const v = overhead == null || overhead < 0 ? null : Math.round(overhead);
  return (
    <group position={[x, 0.7, z]}>
      <RoundedBox args={[0.5, 0.6, 0.18]} radius={0.02} smoothness={3} castShadow receiveShadow>
        <meshStandardMaterial color="#14181c" roughness={0.35} metalness={0.4} />
      </RoundedBox>
      <mesh position={[0, 0.2, 0.092]}><planeGeometry args={[0.28, 0.04]} /><meshStandardMaterial map={word} transparent roughness={0.5} /></mesh>
      <Screen size={[0.36, 0.19]} position={[0, 0.04, 0.092]} spec={{ title: "OVERHEAD TANK", line1: v == null ? "--" : `${v}%`, line2: motorOn ? "Filling" : "Standby", bar: v == null ? null : v / 100, tone: motorOn ? "#3fd6ff" : "#7fb7d6" }} />
      <Lamp position={[-0.12, -0.17, 0.092]} color="#35e08a" lit={motorOn} />
      <Lamp position={[-0.04, -0.17, 0.092]} color="#29b6f6" lit />
      <Lamp position={[0.04, -0.17, 0.092]} color="#ff4d3d" lit={!motorOn} />
      <mesh position={[0.17, -0.17, 0.092]} rotation-x={Math.PI / 2}><cylinderGeometry args={[0.03, 0.03, 0.02, 20]} /><meshStandardMaterial color="#394048" roughness={0.4} metalness={0.5} /></mesh>
      {/* radio antenna */}
      <mesh position={[0.18, 0.4, 0]}><cylinderGeometry args={[0.012, 0.014, 0.22, 10]} /><meshStandardMaterial color="#0d1013" roughness={0.5} /></mesh>
      {[-0.15, 0.15].map((gx) => (<mesh key={gx} position={[gx, -0.34, 0.0]}><cylinderGeometry args={[0.024, 0.024, 0.08, 12]} /><meshStandardMaterial color="#0a0d10" roughness={0.6} /></mesh>))}
    </group>
  );
}

export default function Building({ motorOn, overhead, ground }) {
  const grain = useMemo(() => { const t = grainTexture().clone(); t.repeat.set(10, 8); t.needsUpdate = true; return t; }, []);
  const frames = useMemo(() => windowItems(0.02), []);
  const glass = useMemo(() => windowItems(0.045), []);
  const sills = useMemo(() => windowItems(0.06).map((w) => ({ ...w, p: [w.p[0], w.p[1] - 0.44, w.p[2]] })), []);
  const slabs = useMemo(() => balconyItems(-0.05, 0.32), []);
  const frontRails = useMemo(() => balconyItems(0.2, 0.62), []);
  const sideRails = useMemo(() => balconyItems(0.2, 0.32).flatMap((b) => [-0.58, 0.58].map((dx) => ({ p: [b.p[0] + dx, b.p[1], b.p[2]], ry: Math.PI / 2 }))), []);
  const topRails = useMemo(() => balconyItems(0.44, 0.62), []);
  const wall = <meshStandardMaterial color="#e1d9ca" roughness={0.92} bumpMap={grain} bumpScale={0.7} />;
  const band = <meshStandardMaterial color="#cbc3b3" roughness={0.9} />;
  const glassMap = useMemo(() => glassTexture(), []);
  const glassMat = <meshPhysicalMaterial map={glassMap} color="#ffffff" metalness={0.35} roughness={0.12} clearcoat={0.5} envMapIntensity={0.9} />;
  const ctrX = B.x0 + 3.45 * bay;
  return (
    <group>
      {/* main block, floor bands, corner columns */}
      <mesh position={[B.x0 + W / 2, H / 2, B.z0 + D / 2]} castShadow receiveShadow><boxGeometry args={[W, H, D]} />{wall}</mesh>
      {Array.from({ length: B.floors + 1 }, (_, f) => (
        <mesh key={f} position={[B.x0 + W / 2, f * B.fh + (f === 0 ? 0.06 : -0.04), B.z0 + D / 2]} castShadow><boxGeometry args={[W + 0.1, f === 0 ? 0.12 : 0.08, D + 0.1]} />{band}</mesh>
      ))}
      {[[B.x0, B.z1], [B.x1, B.z1], [B.x0, B.z0], [B.x1, B.z0]].map(([cx, cz], i) => (
        <mesh key={i} position={[cx, H / 2, cz]} castShadow><boxGeometry args={[0.16, H, 0.16]} /><meshStandardMaterial color="#f1eee7" roughness={0.85} /></mesh>
      ))}

      {/* windows: frame, glass, centre bar, sill */}
      <Many items={frames}><boxGeometry args={[0.96, 0.92, 0.06]} /><meshStandardMaterial color="#f4f4f1" roughness={0.5} /></Many>
      <Many items={glass}><boxGeometry args={[0.84, 0.8, 0.05]} />{glassMat}</Many>
      <Many items={glass}><boxGeometry args={[0.03, 0.8, 0.07]} /><meshStandardMaterial color="#f4f4f1" roughness={0.5} /></Many>
      <Many items={sills}><boxGeometry args={[1.04, 0.04, 0.14]} /><meshStandardMaterial color="#f1eee7" roughness={0.7} /></Many>

      {/* balconies */}
      <Many items={slabs}><boxGeometry args={[1.25, 0.1, 0.66]} />{band}</Many>
      <Many items={frontRails}><boxGeometry args={[1.25, 0.46, 0.02]} /><meshPhysicalMaterial color="#9cc3d8" transparent opacity={0.35} roughness={0.05} envMapIntensity={1.6} depthWrite={false} /></Many>
      <Many items={sideRails}><boxGeometry args={[0.6, 0.46, 0.02]} /><meshPhysicalMaterial color="#9cc3d8" transparent opacity={0.35} roughness={0.05} envMapIntensity={1.6} depthWrite={false} /></Many>
      <Many items={topRails}><boxGeometry args={[1.27, 0.035, 0.05]} /><meshStandardMaterial color="#59626b" metalness={0.7} roughness={0.35} /></Many>

      {/* ground floor: entrance door and the pump-room wall */}
      <mesh position={[B.x0 + 1.5 * bay, 0.7, B.z1 + 0.03]} castShadow><boxGeometry args={[0.92, 1.12, 0.06]} /><meshStandardMaterial color="#f4f4f1" roughness={0.5} /></mesh>
      <mesh position={[B.x0 + 1.5 * bay, 0.68, B.z1 + 0.065]}>{<boxGeometry args={[0.8, 1.0, 0.04]} />}{glassMat}</mesh>
      <mesh position={[B.x0 + 3.0 * bay, 0.68, B.z1 + 0.02]} receiveShadow><boxGeometry args={[2 * bay - 0.1, 1.04, 0.04]} /><meshStandardMaterial color="#3a4753" roughness={0.75} /></mesh>
      <mesh position={[B.x0 + 3.0 * bay, 1.24, B.z1 + 0.22]} castShadow><boxGeometry args={[2 * bay + 0.1, 0.05, 0.46]} /><meshStandardMaterial color="#59626b" roughness={0.6} metalness={0.4} /></mesh>
      <ControlPanel x={B.x0 + 2.55 * bay} motorOn={motorOn} overhead={overhead} ground={ground} />
      <PumpController x={ctrX} motorOn={motorOn} overhead={overhead} />

      {/* roof: waterproofing, parapet, lift room */}
      <mesh position={[B.x0 + W / 2, H + 0.03, B.z0 + D / 2]} receiveShadow><boxGeometry args={[W - 0.1, 0.06, D - 0.1]} /><meshStandardMaterial color="#6d7378" roughness={0.95} /></mesh>
      {[[B.x0 + W / 2, B.z1, W + 0.1, 0.12], [B.x0 + W / 2, B.z0, W + 0.1, 0.12], [B.x0, B.z0 + D / 2, 0.12, D + 0.1], [B.x1, B.z0 + D / 2, 0.12, D + 0.1]].map(([px, pz, sx, sz], i) => (
        <mesh key={i} position={[px, H + 0.2, pz]} castShadow><boxGeometry args={[sx, 0.36, sz]} />{wall}</mesh>
      ))}
      <mesh position={[6.0, H + 0.58, -2.0]} castShadow receiveShadow><boxGeometry args={[1.5, 1.0, 1.3]} />{wall}</mesh>
      <mesh position={[6.0, H + 0.1 + 1.12, -2.0]} castShadow><boxGeometry args={[1.62, 0.08, 1.42]} />{band}</mesh>
      <mesh position={[5.25, H + 0.45, -2.0]} castShadow><boxGeometry args={[0.04, 0.7, 0.55]} /><meshStandardMaterial color="#59626b" metalness={0.5} roughness={0.5} /></mesh>
    </group>
  );
}
