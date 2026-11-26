// Pipework: straight runs with elbow joints, clamps and flanges; chevrons slide along the pipe while water is moving.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { flowTexture } from "./textures.js";

const UP = new THREE.Vector3(0, 1, 0);
export const PIPE_BLUE = "#1d6fd4";
const STEEL = "#7d8791";

function toSegments(points) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = new THREE.Vector3(...points[i]);
    const b = new THREE.Vector3(...points[i + 1]);
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) continue;
    dir.normalize();
    out.push({ len, mid: a.clone().add(b).multiplyScalar(0.5), q: new THREE.Quaternion().setFromUnitVectors(UP, dir) });
  }
  return out;
}

// points: [[x,y,z], ...] in the direction the water flows. flanges: [{ at: [x,y,z], axis: "x" | "y" | "z" }]
export function PipeRun({ points, radius = 0.085, color = PIPE_BLUE, flowing = false, speed = 1.1, clampEvery = 0, flanges = [] }) {
  const segs = useMemo(() => toSegments(points), [points]);
  const textures = useMemo(() => segs.map((s) => {
    const t = flowTexture().clone();
    t.repeat.set(1, Math.max(1, Math.round(s.len / 0.5)));
    t.needsUpdate = true;
    return t;
  }), [segs]);
  const overlays = useRef([]);
  const strength = useRef(0);

  useFrame((_, dt) => {
    strength.current = THREE.MathUtils.damp(strength.current, flowing ? 1 : 0, 4, dt);
    overlays.current.forEach((m, i) => {
      if (!m) return;
      m.visible = strength.current > 0.02;
      m.material.opacity = 0.92 * strength.current;
      if (flowing) {
        const tex = textures[i];
        tex.offset.y = (tex.offset.y - (speed * dt * tex.repeat.y) / segs[i].len) % 1;   // moves "speed" units a second along the pipe
      }
    });
  });

  return (
    <group>
      {segs.map((s, i) => (
        <group key={i} position={s.mid} quaternion={s.q}>
          <mesh castShadow receiveShadow>
            <cylinderGeometry args={[radius, radius, s.len, 20]} />
            <meshStandardMaterial color={color} roughness={0.36} metalness={0.12} />
          </mesh>
          <mesh ref={(m) => { overlays.current[i] = m; }} visible={false}>
            <cylinderGeometry args={[radius + 0.007, radius + 0.007, s.len, 20, 1, true]} />
            <meshBasicMaterial map={textures[i]} color="#e6f7ff" transparent opacity={0} depthWrite={false} toneMapped={false} />
          </mesh>
          {clampEvery > 0 && Array.from({ length: Math.floor(s.len / clampEvery) }, (_, k) => (
            <mesh key={k} position-y={-s.len / 2 + clampEvery * (k + 0.6)}>
              <cylinderGeometry args={[radius * 1.2, radius * 1.2, 0.07, 16]} />
              <meshStandardMaterial color="#59626b" roughness={0.5} metalness={0.5} />
            </mesh>
          ))}
        </group>
      ))}
      {points.slice(1, -1).map((p, i) => (
        <mesh key={`j${i}`} position={p} castShadow>
          <sphereGeometry args={[radius * 1.12, 16, 12]} />
          <meshStandardMaterial color={color} roughness={0.36} metalness={0.12} />
        </mesh>
      ))}
      {flanges.map((f, i) => (
        <mesh key={`f${i}`} position={f.at} rotation={f.axis === "x" ? [0, 0, Math.PI / 2] : f.axis === "z" ? [Math.PI / 2, 0, 0] : [0, 0, 0]} castShadow>
          <cylinderGeometry args={[radius * 1.6, radius * 1.6, 0.05, 20]} />
          <meshStandardMaterial color={STEEL} roughness={0.35} metalness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

// Gate valve with a red hand wheel facing the viewer (+z)
export function Valve({ position, radius = 0.085 }) {
  return (
    <group position={position}>
      <mesh castShadow><sphereGeometry args={[radius * 1.7, 20, 14]} /><meshStandardMaterial color="#26384c" roughness={0.45} metalness={0.5} /></mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position-y={s * radius * 2.0} castShadow><cylinderGeometry args={[radius * 1.75, radius * 1.75, 0.045, 20]} /><meshStandardMaterial color={STEEL} roughness={0.35} metalness={0.7} /></mesh>
      ))}
      <mesh position={[0, 0, radius * 2.3]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[radius * 0.5, radius * 0.6, radius * 3, 14]} /><meshStandardMaterial color="#26384c" roughness={0.45} metalness={0.5} /></mesh>
      <group position={[0, 0, radius * 4]}>
        <mesh castShadow><torusGeometry args={[radius * 1.35, 0.013, 8, 28]} /><meshStandardMaterial color="#d33a2c" roughness={0.4} /></mesh>
        <mesh><boxGeometry args={[radius * 2.7, 0.012, 0.012]} /><meshStandardMaterial color="#d33a2c" roughness={0.4} /></mesh>
        <mesh><boxGeometry args={[0.012, radius * 2.7, 0.012]} /><meshStandardMaterial color="#d33a2c" roughness={0.4} /></mesh>
      </group>
    </group>
  );
}

// Water falling from an outlet into a tank, with ripples where it lands. (x, z) = where it lands; the water surface is read from surfaceRef.
export function WaterJet({ x, z, topY, surfaceRef, on, radius = 0.03 }) {
  const tex = useMemo(() => { const t = flowTexture().clone(); t.needsUpdate = true; return t; }, []);
  const group = useRef(), stream = useRef(), core = useRef(), arrows = useRef(), rings = useRef([]);
  const strength = useRef(0);
  useFrame(({ clock }, dt) => {
    strength.current = THREE.MathUtils.damp(strength.current, on ? 1 : 0, 4, dt);
    const s = strength.current;
    const sy = surfaceRef.current, drop = topY - sy;
    const show = s > 0.02 && drop > 0.05;                   // nothing to show when the tank is full up to the outlet
    if (group.current) { group.current.visible = show; group.current.position.y = sy; }
    if (!show) return;
    if (stream.current) { stream.current.position.y = drop / 2; stream.current.scale.y = drop; }
    tex.repeat.y = Math.max(1, Math.round(drop / 0.22));
    if (on) tex.offset.y = (tex.offset.y - (2.6 * dt * tex.repeat.y) / drop) % 1;
    if (core.current) core.current.material.opacity = 0.5 * s;
    if (arrows.current) arrows.current.material.opacity = 0.85 * s;
    rings.current.forEach((r, i) => {
      if (!r) return;
      const ph = (clock.elapsedTime * 0.9 + i * 0.5) % 1;
      r.scale.setScalar(0.6 + ph * 2.4);
      r.material.opacity = (1 - ph) * 0.55 * s;
    });
  });
  return (
    <group ref={group} position={[x, 0, z]} visible={false}>
      {/* a unit-height stream, stretched to the fall; local +y points down so the chevrons run downward */}
      <group ref={stream} rotation-x={Math.PI}>
        <mesh ref={core}><cylinderGeometry args={[radius, radius * 1.15, 1, 12, 1, true]} /><meshPhysicalMaterial color="#6fd0ff" transparent opacity={0} roughness={0.05} depthWrite={false} /></mesh>
        <mesh ref={arrows}><cylinderGeometry args={[radius + 0.006, radius * 1.15 + 0.006, 1, 12, 1, true]} /><meshBasicMaterial map={tex} color="#ffffff" transparent opacity={0} depthWrite={false} toneMapped={false} /></mesh>
      </group>
      {[0, 1].map((i) => (
        <mesh key={i} ref={(m) => { rings.current[i] = m; }} rotation-x={-Math.PI / 2} position-y={0.012}>
          <ringGeometry args={[0.07, 0.1, 28]} />
          <meshBasicMaterial color="#e8f8ff" transparent opacity={0} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}
