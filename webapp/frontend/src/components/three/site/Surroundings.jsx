// Sky, drifting clouds, a far-away city, trees, lighting and reflections for the site.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { cityTexture, cloudTexture } from "./textures.js";

export const HORIZON = "#d9eefb";

// Soft studio-style reflections for glass, water and metal (made in code: nothing to download)
export function Reflections({ intensity = 0.6 }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = intensity;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); room.dispose?.(); };
  }, [gl, scene, intensity]);
  return null;
}

export function Sky() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color("#2b86e0") }, mid: { value: new THREE.Color("#7cc3f4") }, low: { value: new THREE.Color(HORIZON) }, sun: { value: new THREE.Vector3(0.55, 0.5, 0.6).normalize() } },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 vDir; uniform vec3 top; uniform vec3 mid; uniform vec3 low; uniform vec3 sun;
      void main(){
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 c = mix(low, mid, smoothstep(0.0, 0.28, h));
        c = mix(c, top, smoothstep(0.22, 0.9, h));
        float s = max(dot(normalize(vDir), sun), 0.0);
        c += vec3(1.0, 0.92, 0.75) * (pow(s, 90.0) * 0.55 + pow(s, 6.0) * 0.12);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  return <mesh material={mat} renderOrder={-10}><sphereGeometry args={[160, 32, 16]} /></mesh>;
}

const CLOUDS = [[-48, 22, -62, 30], [-10, 28, -78, 38], [34, 20, -66, 28], [62, 30, -84, 42], [-72, 32, -90, 36], [8, 17, -58, 22]];
export function Clouds() {
  const map = useMemo(() => cloudTexture(), []);
  const group = useRef();
  useFrame((_, dt) => {
    group.current?.children.forEach((s, i) => {
      s.position.x += dt * (0.35 + (i % 3) * 0.12);
      if (s.position.x > 95) s.position.x = -95;
    });
  });
  return (
    <group ref={group}>
      {CLOUDS.map(([x, y, z, s], i) => (
        <sprite key={i} position={[x, y, z]} scale={[s, s * 0.5, 1]}>
          <spriteMaterial map={map} transparent opacity={0.9} depthWrite={false} fog={false} />
        </sprite>
      ))}
    </group>
  );
}

// A band of tall blocks far behind the site. Haze (fog) fades them into the sky.
const BLOCKS = (() => {
  const out = []; let seed = 3;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 34; i++) {
    const w = 3 + r() * 4.5, h = 9 + r() * 30;
    out.push({ x: -72 + i * 4.3 + r() * 2, z: -34 - r() * 26, w, d: 3 + r() * 4, h });
  }
  return out;
})();
export function Skyline() {
  const map = useMemo(() => cityTexture(), []);
  return (
    <group>
      {BLOCKS.map((b, i) => (
        <mesh key={i} position={[b.x, b.h / 2 - 0.05, b.z]}>
          <boxGeometry args={[b.w, b.h, b.d]} />
          <meshStandardMaterial map={map} color="#dce8f2" roughness={0.9} metalness={0} />
        </mesh>
      ))}
      {/* ground behind the site, so the city stands on something */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, -36]} receiveShadow>
        <planeGeometry args={[260, 70]} />
        <meshStandardMaterial color="#9db38c" roughness={1} />
      </mesh>
    </group>
  );
}

export function Tree({ position = [0, 0, 0], scale = 1, phase = 0 }) {
  const crown = useRef();
  useFrame(({ clock }) => { if (crown.current) { crown.current.rotation.z = Math.sin(clock.elapsedTime * 0.8 + phase) * 0.02; crown.current.rotation.x = Math.cos(clock.elapsedTime * 0.6 + phase) * 0.015; } });
  return (
    <group position={position} scale={scale}>
      <mesh position={[0, 0.55, 0]} castShadow><cylinderGeometry args={[0.09, 0.14, 1.1, 8]} /><meshStandardMaterial color="#6b4a2f" roughness={1} /></mesh>
      <group ref={crown} position={[0, 1.1, 0]}>
        {[[0, 0.55, 0, 0.62, "#4f8a3c"], [0.3, 0.3, 0.1, 0.45, "#5d9a45"], [-0.28, 0.35, -0.05, 0.48, "#477f37"], [0.05, 0.95, 0.05, 0.4, "#63a24a"]].map(([x, y, z, r, c], i) => (
          <mesh key={i} position={[x, y, z]} castShadow><icosahedronGeometry args={[r, 1]} /><meshStandardMaterial color={c} roughness={0.95} flatShading /></mesh>
        ))}
      </group>
    </group>
  );
}

export function Lights({ shadows }) {
  return (
    <>
      <hemisphereLight args={["#d4ebff", "#8d8472", 0.55]} />
      <directionalLight
        position={[9, 15, 11]} intensity={2.4} color="#fff0d8" castShadow={shadows}
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.04}
        shadow-camera-left={-15} shadow-camera-right={15} shadow-camera-top={14} shadow-camera-bottom={-8} shadow-camera-near={1} shadow-camera-far={60}
      />
      <directionalLight position={[-8, 6, 8]} intensity={0.45} color="#bfdcff" />
    </>
  );
}
