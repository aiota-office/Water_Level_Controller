// A three-phase motor and pump on a base frame: finned motor, fan cowl, terminal box, coupling guard, volute casing, flanges.
import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SITE } from "./layout.js";

const AY = 0.56;                      // height of the shaft above the ground
const BLUE = "#1f55ab", BLUE2 = "#2b69c2", STEEL = "#8b949d", DARK = "#222a33";

const Steel = (p) => <meshStandardMaterial color={STEEL} metalness={0.8} roughness={0.32} {...p} />;

export default function PumpSet({ on }) {
  const { x, z } = SITE.pump;
  const jitter = useRef(), coupling = useRef(), led = useRef();
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (jitter.current) jitter.current.position.y = on ? Math.sin(t * 95) * 0.0013 : 0;     // the set hums while it runs
    if (coupling.current && on) coupling.current.rotation.x += dt * 24;
    if (led.current) led.current.material.emissiveIntensity = on ? 1.6 + Math.sin(t * 6) * 0.5 : 0.2;
  });
  const fins = Array.from({ length: 13 }, (_, i) => -0.4 + i * 0.07);
  return (
    <group position={[x, 0, z]}>
      {/* concrete plinth and steel base frame */}
      <mesh position={[-0.17, 0.07, 0]} castShadow receiveShadow><boxGeometry args={[2.7, 0.14, 1.0]} /><meshStandardMaterial color="#aeaba3" roughness={0.95} /></mesh>
      {[-1.35, 1.0].map((bx) => [-0.38, 0.38].map((bz) => (
        <mesh key={`${bx}${bz}`} position={[bx, 0.16, bz]}><cylinderGeometry args={[0.025, 0.025, 0.06, 8]} /><Steel /></mesh>
      )))}
      <mesh position={[-0.17, 0.18, 0]} castShadow receiveShadow><boxGeometry args={[2.55, 0.07, 0.72]} /><meshStandardMaterial color="#2c3947" roughness={0.5} metalness={0.5} /></mesh>

      <group ref={jitter}>
        {/* motor */}
        <group position={[0.42, AY, 0]}>
          <mesh rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.34, 0.34, 1.0, 40]} /><meshStandardMaterial color={BLUE} roughness={0.42} metalness={0.45} /></mesh>
          {fins.map((fx) => (
            <mesh key={fx} position-x={fx} rotation-y={Math.PI / 2} castShadow><torusGeometry args={[0.345, 0.014, 8, 40]} /><meshStandardMaterial color={BLUE2} roughness={0.4} metalness={0.5} /></mesh>
          ))}
          <mesh position-x={-0.56} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.3, 0.34, 0.12, 36]} /><meshStandardMaterial color="#1a2430" roughness={0.45} metalness={0.6} /></mesh>
          <mesh position-x={0.58} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.31, 0.34, 0.16, 36]} /><meshStandardMaterial color={BLUE} roughness={0.42} metalness={0.45} /></mesh>
          {/* fan cowl with grille slots */}
          <mesh position-x={0.76} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.285, 0.3, 0.22, 36]} /><meshStandardMaterial color="#2a3340" roughness={0.5} metalness={0.5} /></mesh>
          {Array.from({ length: 10 }, (_, i) => (
            <mesh key={i} position={[0.87, 0, 0]} rotation-x={(i * Math.PI) / 10}><boxGeometry args={[0.012, 0.5, 0.02]} /><meshStandardMaterial color="#0f151c" roughness={0.6} /></mesh>
          ))}
          {/* feet */}
          {[-0.34, 0.34].map((fz) => (
            <mesh key={fz} position={[-0.05, -0.33, fz * 0.9]} castShadow><boxGeometry args={[0.72, 0.1, 0.12]} /><meshStandardMaterial color="#1a2430" roughness={0.5} metalness={0.6} /></mesh>
          ))}
          {/* terminal box with a status light, name plate, lifting eye */}
          <mesh position={[0.05, 0.43, 0]} castShadow><boxGeometry args={[0.32, 0.16, 0.24]} /><meshStandardMaterial color="#20303f" roughness={0.5} metalness={0.5} /></mesh>
          <mesh position={[0.2, 0.42, 0.0]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.03, 0.03, 0.08, 12]} /><meshStandardMaterial color="#10161c" roughness={0.6} /></mesh>
          <mesh ref={led} position={[0.0, 0.516, 0.08]}><sphereGeometry args={[0.018, 10, 8]} /><meshStandardMaterial color={on ? "#35e08a" : "#ff5a47"} emissive={on ? "#35e08a" : "#ff5a47"} emissiveIntensity={1.2} toneMapped={false} /></mesh>
          <mesh position={[0.25, 0.01, 0.338]} rotation-x={0.06}><boxGeometry args={[0.28, 0.14, 0.012]} /><meshStandardMaterial color="#cfd6dc" metalness={0.7} roughness={0.35} /></mesh>
          <mesh position={[-0.2, 0.37, 0]} rotation-y={Math.PI / 2}><torusGeometry args={[0.04, 0.012, 8, 16]} /><Steel /></mesh>
        </group>

        {/* coupling guard (open bars) with the rotating coupling inside */}
        <group position={[-0.32, AY, 0]}>
          {Array.from({ length: 8 }, (_, i) => (
            <mesh key={i} position={[0, Math.cos((i * Math.PI) / 4) * 0.14, Math.sin((i * Math.PI) / 4) * 0.14]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.008, 0.008, 0.34, 6]} /><Steel /></mesh>
          ))}
          {[-0.17, 0.17].map((rx) => (<mesh key={rx} position-x={rx} rotation-y={Math.PI / 2}><torusGeometry args={[0.14, 0.01, 8, 28]} /><Steel /></mesh>))}
          <mesh ref={coupling} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.075, 0.075, 0.2, 6]} /><meshStandardMaterial color="#c04a2a" metalness={0.6} roughness={0.4} flatShading /></mesh>
        </group>

        {/* pump: volute casing, cover, suction nozzle (left), delivery nozzle (up) */}
        <group position={[-0.85, AY, 0]}>
          <mesh rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.33, 0.33, 0.28, 40]} /><meshStandardMaterial color={BLUE2} roughness={0.42} metalness={0.5} /></mesh>
          <mesh position-x={0.16} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.26, 0.3, 0.06, 36]} /><meshStandardMaterial color="#1c4a93" roughness={0.45} metalness={0.5} /></mesh>
          <mesh rotation-y={Math.PI / 2}><torusGeometry args={[0.33, 0.02, 8, 40]} /><meshStandardMaterial color={BLUE} roughness={0.4} metalness={0.5} /></mesh>
          <mesh position={[-0.2, 0, 0]} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.1, 0.1, 0.22, 20]} /><meshStandardMaterial color={BLUE2} roughness={0.42} metalness={0.5} /></mesh>
          <mesh position={[-0.34, 0, 0]} rotation-z={Math.PI / 2} castShadow><cylinderGeometry args={[0.16, 0.16, 0.05, 24]} /><Steel /></mesh>
          <mesh position={[0, 0.4, 0]} castShadow><cylinderGeometry args={[0.1, 0.1, 0.18, 20]} /><meshStandardMaterial color={BLUE2} roughness={0.42} metalness={0.5} /></mesh>
          <mesh position={[0, 0.34, 0]} castShadow><cylinderGeometry args={[0.15, 0.15, 0.05, 24]} /><Steel /></mesh>
          {/* pressure gauge */}
          <group position={[0.1, 0.3, 0.2]}>
            <mesh rotation-x={Math.PI / 2}><cylinderGeometry args={[0.055, 0.055, 0.03, 20]} /><Steel /></mesh>
            <mesh position-z={0.017} rotation-x={Math.PI / 2}><circleGeometry args={[0.045, 20]} /><meshStandardMaterial color="#f4f6f8" roughness={0.4} /></mesh>
            <mesh position={[0.008, 0.012, 0.019]} rotation-z={-0.8}><boxGeometry args={[0.004, 0.036, 0.002]} /><meshBasicMaterial color="#d03030" /></mesh>
          </group>
        </group>
      </group>
    </group>
  );
}
