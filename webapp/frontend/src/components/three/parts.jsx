// 3D building blocks: tank, motor, pipe with flowing water, stands, and props for the Help walkthroughs.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SCENE, useTheme } from "../../theme.js";

const WATER = "#2f9be0";
const METAL = "#8fa3b3";

// Smoothly move a ref value toward a target every frame
function useSmooth(target, speed = 2.5) {
  const v = useRef(target);
  useFrame((_, dt) => { v.current += (target - v.current) * Math.min(1, dt * speed); });
  return v;
}

// Pulsing ring on the floor under whatever the Help walkthrough is pointing at
export function Spot({ active, color = "#39a7e0", radius = 1, children, ...props }) {
  const ring = useRef();
  const grp = useRef();
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (ring.current) {
      ring.current.material.opacity = active ? 0.55 + Math.sin(t * 4) * 0.3 : 0;
      ring.current.scale.setScalar(active ? 1 + Math.sin(t * 2) * 0.05 : 1);
    }
    if (grp.current) {
      const s = active ? 1.06 : 1;
      grp.current.scale.lerp(new THREE.Vector3(s, s, s), 0.1);
    }
  });
  return (
    <group {...props}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.02}>
        <ringGeometry args={[radius * 0.9, radius * 1.05, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0} />
      </mesh>
      <group ref={grp}>{children}</group>
    </group>
  );
}

// Tank: glass walls, animated water, dashed LOW / HIGH rings. level 0-100 (null = no data).
export function Tank({ level, low, high, radius = 0.8, height = 1.6, ...props }) {
  const target = level == null ? 0 : Math.max(0, Math.min(100, level));
  const lv = useSmooth(target);
  const water = useRef();
  const surface = useRef();
  useFrame(({ clock }) => {
    const h = Math.max(0.001, (lv.current / 100) * height);
    if (water.current) {
      water.current.scale.y = h;
      water.current.position.y = h / 2;
    }
    if (surface.current) {
      surface.current.position.y = h + Math.sin(clock.getElapsedTime() * 2) * 0.008;
      surface.current.visible = lv.current > 0.5;
    }
  });
  const ringAt = (pct, color) => pct != null && (
    <mesh position-y={(pct / 100) * height} rotation-x={Math.PI / 2}>
      <torusGeometry args={[radius + 0.02, 0.018, 8, 48]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
  return (
    <group {...props}>
      {/* base */}
      <mesh position-y={-0.03}>
        <cylinderGeometry args={[radius + 0.05, radius + 0.08, 0.06, 40]} />
        <meshStandardMaterial color="#5c6f7e" />
      </mesh>
      {/* water */}
      <mesh ref={water}>
        <cylinderGeometry args={[radius * 0.95, radius * 0.95, 1, 40]} />
        <meshStandardMaterial color={WATER} transparent opacity={0.85} roughness={0.2} />
      </mesh>
      <mesh ref={surface} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[radius * 0.95, 40]} />
        <meshStandardMaterial color="#7cc7f2" transparent opacity={0.9} roughness={0.1} />
      </mesh>
      {/* glass */}
      <mesh position-y={height / 2}>
        <cylinderGeometry args={[radius, radius, height, 40, 1, true]} />
        <meshPhysicalMaterial color="#cfe8f6" transparent opacity={0.22} roughness={0.05} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {/* lid */}
      <mesh position-y={height + 0.04}>
        <cylinderGeometry args={[radius + 0.03, radius + 0.03, 0.08, 40]} />
        <meshStandardMaterial color="#d8e3ea" transparent opacity={0.9} />
      </mesh>
      {ringAt(high, "#e0533f")}
      {ringAt(low, "#f0a020")}
    </group>
  );
}

// Ultrasonic sensor node that sits on a tank lid
export function SensorNode({ ...props }) {
  return (
    <group {...props}>
      <mesh position-y={0.09}>
        <boxGeometry args={[0.36, 0.18, 0.26]} />
        <meshStandardMaterial color="#f2f5f7" />
      </mesh>
      {[-0.08, 0.08].map((x) => (
        <mesh key={x} position={[x, 0.09, 0.135]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.05, 0.05, 0.03, 20]} />
          <meshStandardMaterial color="#9aa8b3" metalness={0.6} roughness={0.3} />
        </mesh>
      ))}
      <mesh position={[0.14, 0.3, -0.08]}>
        <cylinderGeometry args={[0.012, 0.012, 0.28, 8]} />
        <meshStandardMaterial color="#333" />
      </mesh>
    </group>
  );
}

// Motor + pump. Fan spins and body hums when ON; status light green / red.
export function Motor({ on, ...props }) {
  const fan = useRef();
  const body = useRef();
  const speed = useSmooth(on ? 1 : 0, 1.5);
  useFrame(({ clock }, dt) => {
    if (fan.current) fan.current.rotation.x += dt * 25 * speed.current;
    if (body.current) body.current.position.y = on ? Math.sin(clock.getElapsedTime() * 60) * 0.004 : 0;
  });
  return (
    <group {...props}>
      <mesh position-y={0.04}>
        <boxGeometry args={[1.3, 0.08, 0.6]} />
        <meshStandardMaterial color="#47596a" />
      </mesh>
      <group ref={body} >
        {/* motor body with fins */}
        <mesh position={[-0.15, 0.36, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.26, 0.26, 0.7, 32]} />
          <meshStandardMaterial color="#2f6fa8" metalness={0.4} roughness={0.4} />
        </mesh>
        {[-0.4, -0.28, -0.16, -0.04, 0.08].map((x) => (
          <mesh key={x} position={[x, 0.36, 0]} rotation-y={Math.PI / 2}>
            <torusGeometry args={[0.27, 0.02, 6, 32]} />
            <meshStandardMaterial color="#285e8f" />
          </mesh>
        ))}
        {/* fan cover with spinning blades */}
        <mesh position={[-0.55, 0.36, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.24, 0.26, 0.12, 32, 1, true]} />
          <meshStandardMaterial color="#244d73" side={THREE.DoubleSide} />
        </mesh>
        <group ref={fan} position={[-0.57, 0.36, 0]}>
          {[0, 1, 2, 3].map((i) => (
            <mesh key={i} rotation-x={(i * Math.PI) / 2}>
              <boxGeometry args={[0.02, 0.4, 0.07]} />
              <meshStandardMaterial color="#d0d7dd" />
            </mesh>
          ))}
        </group>
        {/* pump housing */}
        <mesh position={[0.38, 0.36, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.2, 0.2, 0.36, 32]} />
          <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[0.6, 0.36, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.07, 0.07, 0.12, 16]} />
          <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[0.38, 0.62, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.2, 16]} />
          <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
        </mesh>
        {/* status light */}
        <mesh position={[-0.15, 0.66, 0]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshStandardMaterial color={on ? "#2ecc71" : "#e74c3c"} emissive={on ? "#2ecc71" : "#e74c3c"} emissiveIntensity={on ? 1.6 : 0.6} />
        </mesh>
      </group>
    </group>
  );
}

// Pipe along a path; when flowing, drops of water travel along it
export function Pipe({ points, flowing, radius = 0.05, color = "#9aa8b3", drops = 14 }) {
  const key = JSON.stringify(points);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.05), [key]);
  const refs = useRef([]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    refs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = flowing;
      if (flowing) m.position.copy(curve.getPointAt((t * 0.35 + i / drops) % 1));
    });
  });
  return (
    <group>
      <mesh>
        <tubeGeometry args={[curve, 80, radius, 10, false]} />
        <meshStandardMaterial color={color} metalness={0.5} roughness={0.35} transparent opacity={0.75} />
      </mesh>
      {Array.from({ length: drops }, (_, i) => (
        <mesh key={i} ref={(m) => (refs.current[i] = m)}>
          <sphereGeometry args={[radius * 0.85, 10, 10]} />
          <meshStandardMaterial color={WATER} emissive={WATER} emissiveIntensity={0.6} />
        </mesh>
      ))}
    </group>
  );
}

export function Stand({ height = 2, width = 1.5, ...props }) {
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [x * width * 0.4, height / 2, z * width * 0.4]);
  return (
    <group {...props}>
      {legs.map((p, i) => (
        <mesh key={i} position={p}>
          <boxGeometry args={[0.08, height, 0.08]} />
          <meshStandardMaterial color="#6b7c89" />
        </mesh>
      ))}
      <mesh position-y={height}>
        <boxGeometry args={[width, 0.08, width]} />
        <meshStandardMaterial color="#7d8e9b" />
      </mesh>
    </group>
  );
}

// Sky colour behind the 3D scenes, light or dark with the theme
export function SceneSky() {
  const theme = useTheme();
  return <color attach="background" args={[SCENE[theme].sky]} />;
}

export function Floor({ size = 14 }) {
  const theme = useTheme();
  return (
    <mesh rotation-x={-Math.PI / 2} receiveShadow>
      <circleGeometry args={[size / 2, 64]} />
      <meshStandardMaterial color={SCENE[theme].floor} />
    </mesh>
  );
}

// ---------- props for the Help walkthroughs ----------

export function Laptop({ screenText = false, ...props }) {
  const lines = useRef([]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    lines.current.forEach((m, i) => { if (m) m.scale.x = screenText ? 0.4 + 0.6 * Math.abs(Math.sin(t * 1.5 + i)) : 0.001; });
  });
  return (
    <group {...props}>
      <mesh position-y={0.03}>
        <boxGeometry args={[1.2, 0.05, 0.8]} />
        <meshStandardMaterial color="#c3ccd3" metalness={0.5} roughness={0.3} />
      </mesh>
      <group position={[0, 0.03, -0.4]} rotation-x={-0.25}>
        <mesh position-y={0.4}>
          <boxGeometry args={[1.2, 0.8, 0.04]} />
          <meshStandardMaterial color="#c3ccd3" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[0, 0.4, 0.025]}>
          <planeGeometry args={[1.08, 0.68]} />
          <meshStandardMaterial color="#0d1b26" emissive="#0d2436" />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => (
          <mesh key={i} ref={(m) => (lines.current[i] = m)} position={[-0.1, 0.65 - i * 0.11, 0.03]}>
            <planeGeometry args={[0.8, 0.04]} />
            <meshBasicMaterial color={["#7cc7f2", "#9be38f", "#f0c674", "#7cc7f2", "#c792ea"][i]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

// ESP32 board (PCB) with a LoRa antenna
export function Board({ glow = false, color = "#1f7a4a", ...props }) {
  const led = useRef();
  useFrame(({ clock }) => {
    if (led.current) led.current.material.emissiveIntensity = glow ? 1 + Math.sin(clock.getElapsedTime() * 8) : 0.2;
  });
  return (
    <group {...props}>
      <mesh position-y={0.03}>
        <boxGeometry args={[0.9, 0.05, 0.6]} />
        <meshStandardMaterial color={color} />
      </mesh>
      <mesh position={[-0.1, 0.09, 0]}>
        <boxGeometry args={[0.36, 0.07, 0.3]} />
        <meshStandardMaterial color="#b9c2c9" metalness={0.8} roughness={0.25} />
      </mesh>
      <mesh position={[0.3, 0.08, -0.15]}>
        <boxGeometry args={[0.18, 0.05, 0.18]} />
        <meshStandardMaterial color="#222" />
      </mesh>
      <mesh ref={led} position={[0.3, 0.08, 0.18]}>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshStandardMaterial color="#39a7e0" emissive="#39a7e0" />
      </mesh>
      <mesh position={[0.38, 0.3, -0.22]}>
        <cylinderGeometry args={[0.015, 0.015, 0.45, 8]} />
        <meshStandardMaterial color="#222" />
      </mesh>
    </group>
  );
}

// Motor controller box with two relays
export function ControllerBox({ relay1 = false, relay2 = false, ...props }) {
  return (
    <group {...props}>
      <mesh position-y={0.3}>
        <boxGeometry args={[0.9, 0.6, 0.35]} />
        <meshStandardMaterial color="#e9eef2" />
      </mesh>
      {[[-0.2, relay1], [0.2, relay2]].map(([x, on]) => (
        <group key={x} position={[x, 0.3, 0.18]}>
          <mesh>
            <boxGeometry args={[0.25, 0.3, 0.04]} />
            <meshStandardMaterial color="#2d6cb5" />
          </mesh>
          <mesh position={[0, 0.2, 0]}>
            <sphereGeometry args={[0.035, 12, 12]} />
            <meshStandardMaterial color={on ? "#2ecc71" : "#55606a"} emissive={on ? "#2ecc71" : "#000"} emissiveIntensity={1.5} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function Router({ waves = false, ...props }) {
  const rings = useRef([]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    rings.current.forEach((m, i) => {
      if (!m) return;
      const p = (t * 0.8 + i / 3) % 1;
      m.scale.setScalar(0.3 + p * 1.4);
      m.material.opacity = waves ? (1 - p) * 0.7 : 0;
    });
  });
  return (
    <group {...props}>
      <mesh position-y={0.08}>
        <boxGeometry args={[0.7, 0.14, 0.45]} />
        <meshStandardMaterial color="#e3e8ec" />
      </mesh>
      {[-0.22, 0.22].map((x) => (
        <mesh key={x} position={[x, 0.35, -0.15]}>
          <cylinderGeometry args={[0.02, 0.02, 0.45, 8]} />
          <meshStandardMaterial color="#333" />
        </mesh>
      ))}
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => (rings.current[i] = m)} position-y={0.4} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.45, 0.5, 40]} />
          <meshBasicMaterial color="#7cc7f2" transparent opacity={0} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

export function Person({ color = "#39a7e0", ...props }) {
  return (
    <group {...props}>
      <mesh position-y={0.45}>
        <capsuleGeometry args={[0.22, 0.45, 8, 16]} />
        <meshStandardMaterial color={color} />
      </mesh>
      <mesh position-y={1.05}>
        <sphereGeometry args={[0.18, 24, 24]} />
        <meshStandardMaterial color="#f1c9a5" />
      </mesh>
    </group>
  );
}

// Clock face with a turning hand (schedules)
export function ClockProp({ spinning = false, ...props }) {
  const hand = useRef();
  useFrame((_, dt) => { if (hand.current && spinning) hand.current.rotation.z -= dt * 2; });
  // Upright clock face (facing +z) on a short post
  return (
    <group {...props}>
      <group position-y={0.95}>
        <mesh rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.55, 0.55, 0.1, 48]} />
          <meshStandardMaterial color="#f4f6f8" />
        </mesh>
        <mesh rotation-x={Math.PI / 2} position-z={-0.001}>
          <torusGeometry args={[0.55, 0.04, 8, 48]} />
          <meshStandardMaterial color="#2f6fa8" />
        </mesh>
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2;
          return (
            <mesh key={i} position={[Math.sin(a) * 0.44, Math.cos(a) * 0.44, 0.06]} rotation-z={-a}>
              <boxGeometry args={[0.03, i % 3 === 0 ? 0.12 : 0.06, 0.01]} />
              <meshStandardMaterial color="#13232f" />
            </mesh>
          );
        })}
        <mesh position={[0.1, 0.06, 0.07]} rotation-z={-1}>
          <boxGeometry args={[0.05, 0.26, 0.01]} />
          <meshStandardMaterial color="#13232f" />
        </mesh>
        <group ref={hand} position-z={0.08}>
          <mesh position-y={0.18}>
            <boxGeometry args={[0.035, 0.38, 0.01]} />
            <meshStandardMaterial color="#e0533f" />
          </mesh>
        </group>
        <mesh position-z={0.09} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.04, 0.04, 0.02, 16]} />
          <meshStandardMaterial color="#e0533f" />
        </mesh>
      </group>
      <mesh position-y={0.2}>
        <cylinderGeometry args={[0.05, 0.05, 0.4, 8]} />
        <meshStandardMaterial color="#6b7c89" />
      </mesh>
    </group>
  );
}

// Speech bubble (raise an issue)
export function Bubble({ color = "#f0a020", ...props }) {
  const g = useRef();
  useFrame(({ clock }) => { if (g.current) g.current.position.y = 1 + Math.sin(clock.getElapsedTime() * 2) * 0.08; });
  return (
    <group {...props}>
      <group ref={g}>
        <mesh>
          <sphereGeometry args={[0.38, 32, 24]} />
          <meshStandardMaterial color={color} />
        </mesh>
        <mesh position={[0, 0.05, 0.36]}>
          <boxGeometry args={[0.07, 0.3, 0.05]} />
          <meshStandardMaterial color="#fff" />
        </mesh>
        <mesh position={[0, -0.18, 0.36]}>
          <sphereGeometry args={[0.04, 12, 12]} />
          <meshStandardMaterial color="#fff" />
        </mesh>
      </group>
    </group>
  );
}

// Stack of request cards; the top one slides in when `incoming`
export function QueueCards({ incoming = false, ...props }) {
  const top = useRef();
  useFrame(({ clock }) => {
    if (!top.current) return;
    const p = incoming ? (clock.getElapsedTime() * 0.6) % 1 : 1;
    top.current.position.x = (1 - Math.min(1, p * 1.5)) * -2.2;
    top.current.position.y = 0.42;
  });
  return (
    <group {...props}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[0, 0.06 + i * 0.12, 0]} rotation-y={i * 0.05}>
          <boxGeometry args={[1, 0.08, 0.7]} />
          <meshStandardMaterial color={["#d9e2e8", "#e5ecf0", "#f0f4f7"][i]} />
        </mesh>
      ))}
      <mesh ref={top}>
        <boxGeometry args={[1, 0.08, 0.7]} />
        <meshStandardMaterial color="#f0a020" emissive="#f0a020" emissiveIntensity={0.3} />
      </mesh>
    </group>
  );
}

export function CheckMark({ shown = true, color = "#2ecc71", ...props }) {
  const g = useRef();
  useFrame((_, dt) => {
    if (!g.current) return;
    const s = shown ? 1 : 0.001;
    g.current.scale.lerp(new THREE.Vector3(s, s, s), Math.min(1, dt * 5));
    g.current.rotation.y += dt * 0.8;
  });
  return (
    <group {...props}>
      <group ref={g} position-y={0.8}>
        <mesh position={[-0.15, -0.05, 0]} rotation-z={Math.PI / 4}>
          <boxGeometry args={[0.12, 0.4, 0.12]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0.12, 0.12, 0]} rotation-z={-Math.PI / 5}>
          <boxGeometry args={[0.12, 0.75, 0.12]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
        </mesh>
      </group>
    </group>
  );
}

// Firmware file (.bin) shown as a glowing block
export function FirmwareBlock({ shown = true, ...props }) {
  const g = useRef();
  useFrame(({ clock }, dt) => {
    if (!g.current) return;
    const s = shown ? 1 : 0.001;
    g.current.scale.lerp(new THREE.Vector3(s, s, s), Math.min(1, dt * 4));
    g.current.rotation.y = clock.getElapsedTime() * 0.8;
    g.current.position.y = 0.5 + Math.sin(clock.getElapsedTime() * 2) * 0.06;
  });
  return (
    <group {...props}>
      <group ref={g}>
        <mesh>
          <boxGeometry args={[0.5, 0.6, 0.12]} />
          <meshStandardMaterial color="#7a5ce0" emissive="#7a5ce0" emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 0.05, 0.065]}>
          <planeGeometry args={[0.3, 0.06]} />
          <meshBasicMaterial color="#fff" />
        </mesh>
        <mesh position={[0, -0.08, 0.065]}>
          <planeGeometry args={[0.3, 0.06]} />
          <meshBasicMaterial color="#fff" />
        </mesh>
      </group>
    </group>
  );
}
