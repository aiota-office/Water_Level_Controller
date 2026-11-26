// The ground in cross-section (soil layers, with a window onto the underground tank), the lawn on top, and the paving by the pump.
import { useMemo } from "react";
import * as THREE from "three";
import { grainTexture, grassTexture, soilTexture } from "./textures.js";
import { SITE } from "./layout.js";
import { Tree } from "./Surroundings.jsx";

export default function Ground() {
  const { x0, x1, z0, z1, bottom } = SITE.slab;
  const W = x1 - x0, D = z1 - z0, Hh = -bottom;
  const ug = SITE.ug;
  const soil = useMemo(() => soilTexture(), []);
  const front = useMemo(() => {
    const t = soil.clone();
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(1 / 13, 1 / 3.6); t.offset.set(0, 1);   // layers repeat along the cut (3.6 deep); the last one continues downward
    t.needsUpdate = true;
    return t;
  }, [soil]);
  const side = useMemo(() => { const t = soil.clone(); t.repeat.set(1 / D, 1 / Hh); t.offset.set(0, 1); t.needsUpdate = true; return t; }, [soil, D, Hh]);
  const frontShape = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(x0, bottom); s.lineTo(x1, bottom); s.lineTo(x1, 0); s.lineTo(x0, 0); s.lineTo(x0, bottom);
    const hole = new THREE.Path();                      // the window onto the tank
    hole.moveTo(ug.x0, ug.y0); hole.lineTo(ug.x0, -0.01); hole.lineTo(ug.x1, -0.01); hole.lineTo(ug.x1, ug.y0); hole.lineTo(ug.x0, ug.y0);
    s.holes.push(hole);
    return new THREE.ShapeGeometry(s);
  }, [x0, x1, bottom, ug]);
  const grass = useMemo(() => grassTexture(), []);
  const paving = useMemo(() => { const t = grainTexture().clone(); t.repeat.set(8, 2); t.needsUpdate = true; return t; }, []);
  return (
    <group>
      <mesh geometry={frontShape} position={[0, 0, z1]} receiveShadow><meshStandardMaterial map={front} roughness={1} /></mesh>
      <mesh position={[x0, bottom / 2, (z0 + z1) / 2]} rotation-y={-Math.PI / 2}><planeGeometry args={[D, Hh]} /><meshStandardMaterial map={side} roughness={1} /></mesh>
      <mesh position={[x1, bottom / 2, (z0 + z1) / 2]} rotation-y={Math.PI / 2}><planeGeometry args={[D, Hh]} /><meshStandardMaterial map={side} roughness={1} /></mesh>
      <mesh position={[(x0 + x1) / 2, bottom / 2, z0]} rotation-y={Math.PI}><planeGeometry args={[W, Hh]} /><meshStandardMaterial color="#4b3827" roughness={1} /></mesh>
      {/* lawn */}
      <mesh position={[(x0 + x1) / 2, 0, (z0 + z1) / 2]} rotation-x={-Math.PI / 2} receiveShadow><planeGeometry args={[W, D]} /><meshStandardMaterial map={grass} roughness={1} /></mesh>
      {/* paving around the pump and the building */}
      <mesh position={[(-3.4 + 7.3) / 2, 0.004, (-0.2 + 1.85) / 2]} rotation-x={-Math.PI / 2} receiveShadow><planeGeometry args={[10.7, 2.05]} /><meshStandardMaterial color="#bdbab3" roughness={0.92} bumpMap={paving} bumpScale={0.5} /></mesh>
      <Tree position={[7.0, 0, 0.7]} scale={1.5} phase={0.4} />
      <Tree position={[-8.5, 0, -1.4]} scale={1.15} phase={1.7} />
      <Tree position={[7.1, 0, -3.1]} scale={1.3} phase={2.6} />
    </group>
  );
}
