// Water volumes, the overhead tank on the roof, the underground tank cut-away, and the wireless level sensors.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Billboard } from "@react-three/drei";
import * as THREE from "three";
import { grainTexture } from "./textures.js";
import { SITE } from "./layout.js";

// Water that rises and falls smoothly, with a gently moving surface. It writes the current surface height into surfaceRef.
export function WaterBody({ shape = "box", w = 1, d = 1, r = 1, h = 1, bottomY = 0, level, surfaceRef, deep = "#0f6fc2", top = "#3fb4f2" }) {
  const body = useRef(), surf = useRef(), cur = useRef(null);
  const target = THREE.MathUtils.clamp((level == null || level < 0 ? 0 : level) / 100, 0, 1);
  const geo = useMemo(() => {
    const g = shape === "box" ? new THREE.PlaneGeometry(w, d, 22, 22) : new THREE.RingGeometry(0.001, r, 48, 10);
    g.rotateX(-Math.PI / 2);
    return g;
  }, [shape, w, d, r]);

  useFrame(({ clock }, dt) => {
    cur.current = THREE.MathUtils.damp(cur.current ?? target, target, 2.2, dt);
    const hh = Math.max(0.002, cur.current * h);
    if (body.current) { body.current.scale.y = hh; body.current.position.y = bottomY + hh / 2; body.current.visible = hh > 0.02; }
    if (surf.current) { surf.current.position.y = bottomY + hh; surf.current.visible = hh > 0.02; }
    if (surfaceRef) surfaceRef.current = bottomY + hh;
    const p = geo.attributes.position, t = clock.elapsedTime;
    for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) * 2.3 + t * 1.7) * 0.012 + Math.cos(p.getZ(i) * 2.7 + t * 1.3) * 0.009);
    p.needsUpdate = true;
    geo.computeVertexNormals();
  });

  return (
    <group>
      <mesh ref={body} renderOrder={1}>
        {shape === "box" ? <boxGeometry args={[w, 1, d]} /> : <cylinderGeometry args={[r, r, 1, 48]} />}
        <meshStandardMaterial color={deep} transparent opacity={0.82} roughness={0.3} envMapIntensity={0.15} depthWrite={false} />
      </mesh>
      <mesh ref={surf} geometry={geo} renderOrder={2}>
        <meshStandardMaterial color={top} transparent opacity={0.85} roughness={0.12} metalness={0.05} envMapIntensity={0.7} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

// Wireless signal: arcs that grow and fade, always facing the viewer
function SignalArcs({ position, color = "#29b6f6", on = true }) {
  const arcs = useRef([]);
  useFrame(({ clock }) => {
    arcs.current.forEach((m, i) => {
      if (!m) return;
      const ph = (clock.elapsedTime * 0.75 + i / 3) % 1;
      m.scale.setScalar(0.55 + ph * 1.5);
      m.material.opacity = on ? (1 - ph) * 0.85 : 0;
    });
  });
  return (
    <Billboard position={position}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => { arcs.current[i] = m; }}>
          <ringGeometry args={[0.2, 0.225, 28, 1, Math.PI * 0.22, Math.PI * 0.56]} />
          <meshBasicMaterial color={color} transparent opacity={0} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </Billboard>
  );
}

// Level sensor: a white puck with a status light, a faint sound beam down to the water, and radio arcs
export function Sensor({ position, surfaceRef, error = false, beam = true, arcsAt = null }) {
  const cone = useRef(), led = useRef();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (led.current) led.current.material.emissiveIntensity = 1.2 + Math.sin(t * 5) * 0.8;
    if (cone.current && beam && surfaceRef) {
      const dist = Math.max(0.05, position[1] - 0.04 - surfaceRef.current);
      cone.current.scale.set(dist * 0.27, dist, dist * 0.27);
      cone.current.position.y = -0.04 - dist / 2;
      cone.current.material.opacity = 0.07 + 0.05 * Math.max(0, Math.sin(t * 4));
    }
  });
  const ledColor = error ? "#ff4d3d" : "#35e08a";
  return (
    <group position={position}>
      <mesh castShadow><cylinderGeometry args={[0.1, 0.1, 0.07, 24]} /><meshStandardMaterial color="#f2f5f8" roughness={0.35} metalness={0.1} /></mesh>
      <mesh position-y={-0.045}><cylinderGeometry args={[0.07, 0.07, 0.025, 20]} /><meshStandardMaterial color="#1c2a36" roughness={0.3} metalness={0.4} /></mesh>
      <mesh ref={led} position={[0.06, 0.037, 0]}><sphereGeometry args={[0.014, 10, 8]} /><meshStandardMaterial color={ledColor} emissive={ledColor} emissiveIntensity={1.5} toneMapped={false} /></mesh>
      {beam && (
        <mesh ref={cone} renderOrder={4}>
          <coneGeometry args={[1, 1, 28, 1, true]} />
          <meshBasicMaterial color="#8fe0ff" transparent opacity={0.1} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} />
        </mesh>
      )}
      {arcsAt && <SignalArcs position={arcsAt} color={error ? "#ff6a5a" : "#29b6f6"} />}
    </group>
  );
}

// ---------- overhead tank on the roof ----------
export function OverheadTank({ level, low, high, error, surfaceRef }) {
  const { x, z, r, base, shellH, waterH } = SITE.oh;
  const grain = useMemo(() => grainTexture(), []);
  const ribs = [0.08, 0.36, 0.64, 0.92, 1.2, 1.48];
  const mark = (pctv, color) => pctv == null ? null : (
    <mesh position-y={base + (pctv / 100) * waterH} rotation-x={Math.PI / 2}>
      <torusGeometry args={[r + 0.03, 0.011, 8, 72]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  );
  return (
    <group position={[x, 0, z]}>
      {/* concrete plinth on the roof */}
      <mesh position-y={base - 0.15} castShadow receiveShadow>
        <boxGeometry args={[2.5, 0.3, 2.5]} />
        <meshStandardMaterial color="#b9b6ae" roughness={0.92} bumpMap={grain} bumpScale={0.6} />
      </mesh>
      <WaterBody shape="cyl" r={r - 0.05} h={waterH} bottomY={base + 0.05} level={level} surfaceRef={surfaceRef} />
      {/* clear tank wall so the water can be seen: a digital twin cut-away */}
      <mesh position-y={base + shellH / 2} renderOrder={3}>
        <cylinderGeometry args={[r, r, shellH, 56, 1, true]} />
        <meshPhysicalMaterial color="#e3f1ff" transparent opacity={0.2} roughness={0.1} metalness={0} clearcoat={0.8} envMapIntensity={1.8} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh position-y={base + 0.025} castShadow><cylinderGeometry args={[r, r, 0.05, 56]} /><meshStandardMaterial color="#d7e6f3" roughness={0.5} /></mesh>
      {ribs.map((y) => (
        <mesh key={y} position-y={base + y} rotation-x={Math.PI / 2} castShadow><torusGeometry args={[r + 0.012, 0.022, 8, 72]} /><meshStandardMaterial color="#cfe0ee" roughness={0.45} /></mesh>
      ))}
      <mesh position-y={base + shellH} castShadow><cylinderGeometry args={[r * 0.97, r + 0.015, 0.05, 56]} /><meshStandardMaterial color="#cfe0ee" roughness={0.45} /></mesh>
      <mesh position-y={base + shellH + 0.05} castShadow><sphereGeometry args={[r * 0.97, 48, 14, 0, Math.PI * 2, 0, 0.32]} /><meshStandardMaterial color="#d9e8f4" roughness={0.4} /></mesh>
      <mesh position-y={base + shellH + 0.31} castShadow><cylinderGeometry args={[0.2, 0.22, 0.06, 28]} /><meshStandardMaterial color="#2b78c8" roughness={0.4} /></mesh>
      {/* threshold rings: where the controller starts (low) and stops (high) the motor */}
      {mark(low, "#ffb02e")}
      {mark(high, "#3be08b")}
      <Sensor position={[0, base + shellH - 0.05, 0]} surfaceRef={surfaceRef} error={error} arcsAt={[0, base + shellH + 0.75, 0]} />
    </group>
  );
}

// ---------- underground tank, seen through a cut-away ----------
export function UndergroundTank({ level, gmin, error, surfaceRef }) {
  const { inner: I, x0, x1, z0, y0 } = SITE.ug;
  const grain = useMemo(() => grainTexture(), []);
  const w = I.x1 - I.x0, d = I.z1 - I.z0, h = I.y1 - I.y0, cx = (I.x0 + I.x1) / 2, cz = (I.z0 + I.z1) / 2;
  const concrete = <meshStandardMaterial color="#a7abae" roughness={0.95} bumpMap={grain} bumpScale={0.8} />;
  const zf = SITE.slab.z1;
  return (
    <group>
      {/* inside of the tank: floor, back and side walls, roof slab */}
      <mesh position={[cx, y0 + 0.1, (z0 + zf) / 2]} receiveShadow><boxGeometry args={[x1 - x0, 0.2, zf - z0]} />{concrete}</mesh>
      <mesh position={[cx, (I.y0 + I.y1) / 2, z0 + 0.075]} receiveShadow><boxGeometry args={[x1 - x0, h + 0.2, 0.15]} />{concrete}</mesh>
      <mesh position={[x0 + 0.075, (I.y0 + I.y1) / 2, (z0 + zf) / 2]} receiveShadow><boxGeometry args={[0.15, h + 0.2, zf - z0]} />{concrete}</mesh>
      <mesh position={[x1 - 0.075, (I.y0 + I.y1) / 2, (z0 + zf) / 2]} receiveShadow><boxGeometry args={[0.15, h + 0.2, zf - z0]} />{concrete}</mesh>
      <mesh position={[cx, -0.16, (z0 + zf) / 2]} castShadow receiveShadow><boxGeometry args={[x1 - x0, 0.3, zf - z0]} />{concrete}</mesh>
      <group position={[cx, 0, cz]}><WaterBody shape="box" w={w - 0.04} d={d - 0.04} h={h - 0.05} bottomY={I.y0} level={level} surfaceRef={surfaceRef} /></group>
      {/* front frame and the clear front wall */}
      {[[cx, I.y1 + 0.15, x1 - x0, 0.3], [cx, y0 + 0.1, x1 - x0, 0.2]].map(([px, py, pw, ph], i) => (
        <mesh key={i} position={[px, py, zf - 0.03]} castShadow><boxGeometry args={[pw, ph, 0.06]} />{concrete}</mesh>
      ))}
      {[x0 + 0.075, x1 - 0.075].map((px) => (
        <mesh key={px} position={[px, (I.y0 + I.y1) / 2, zf - 0.03]}><boxGeometry args={[0.15, h + 0.2, 0.06]} />{concrete}</mesh>
      ))}
      <mesh position={[cx, (I.y0 + I.y1) / 2, zf - 0.03]} renderOrder={5}>
        <planeGeometry args={[w, h]} />
        <meshPhysicalMaterial color="#e6f4ff" transparent opacity={0.1} roughness={0.05} clearcoat={1} envMapIntensity={2} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      {/* minimum-level line */}
      {gmin != null && (
        <mesh position={[cx, I.y0 + (gmin / 100) * (h - 0.05), zf - 0.05]}>
          <boxGeometry args={[w, 0.014, 0.01]} /><meshBasicMaterial color="#ffb02e" toneMapped={false} />
        </mesh>
      )}
      {/* ladder on the right wall */}
      <group position={[x1 - 0.22, 0, 1.0]}>
        {[-0.12, 0.12].map((dx) => (<mesh key={dx} position={[dx, (I.y0 + I.y1) / 2, 0]}><cylinderGeometry args={[0.018, 0.018, h, 8]} /><meshStandardMaterial color="#8a949c" metalness={0.8} roughness={0.35} /></mesh>))}
        {Array.from({ length: 8 }, (_, i) => (<mesh key={i} position={[0, I.y0 + 0.22 + i * 0.25, 0]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.012, 0.012, 0.24, 8]} /><meshStandardMaterial color="#8a949c" metalness={0.8} roughness={0.35} /></mesh>))}
      </group>
      {/* manhole cover and vent pipe on the ground above the tank */}
      <mesh position={[-5.0, 0.012, 0.0]} receiveShadow><cylinderGeometry args={[0.38, 0.38, 0.03, 32]} /><meshStandardMaterial color="#3a4046" metalness={0.7} roughness={0.5} /></mesh>
      <mesh position={[-5.0, 0.03, 0.0]}><torusGeometry args={[0.38, 0.015, 8, 32]} /><meshStandardMaterial color="#59626b" metalness={0.7} roughness={0.4} /></mesh>
      <group position={[-7.5, 0, -0.4]}>
        <mesh position-y={0.35} castShadow><cylinderGeometry args={[0.05, 0.05, 0.7, 12]} /><meshStandardMaterial color="#8d97a1" metalness={0.6} roughness={0.4} /></mesh>
        <mesh position={[0.1, 0.72, 0]} rotation-z={Math.PI / 2} castShadow><torusGeometry args={[0.1, 0.05, 8, 14, Math.PI]} /><meshStandardMaterial color="#8d97a1" metalness={0.6} roughness={0.4} /></mesh>
      </group>
      {/* sensor under the roof slab, and a post with the radio antenna above ground */}
      <Sensor position={[-6.0, I.y1 - 0.04, 0.2]} surfaceRef={surfaceRef} error={error} />
      <group position={[-6.7, 0, 1.0]}>
        <mesh position-y={0.45} castShadow><cylinderGeometry args={[0.03, 0.04, 0.9, 10]} /><meshStandardMaterial color="#8d97a1" metalness={0.6} roughness={0.4} /></mesh>
        <mesh position-y={0.97} castShadow><cylinderGeometry args={[0.1, 0.1, 0.14, 24]} /><meshStandardMaterial color="#f2f5f8" roughness={0.35} /></mesh>
        <mesh position-y={1.12}><cylinderGeometry args={[0.012, 0.012, 0.22, 8]} /><meshStandardMaterial color="#1c2a36" roughness={0.4} /></mesh>
        <SignalArcs position={[0, 1.55, 0]} color={error ? "#ff6a5a" : "#29b6f6"} />
      </group>
    </group>
  );
}
