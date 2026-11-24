// The owner's site in 3D: ground tank -> motor -> pipe -> overhead tank on its stand.
import { Component, useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { Floor, Motor, Pipe, SceneSky, SensorNode, Stand, Tank } from "./parts.jsx";

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch {
    return false;
  }
}

// If 3D cannot run (old phone, WebGL off), show the plain fallback instead of a broken page
export class Safe3D extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: !webglAvailable() };
  }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() {}
  render() { return this.state.failed ? (this.props.fallback ?? null) : this.props.children; }
}

// -1 = the sensor sent "no reading" (sensor error): never show it as a level
const pct = (v) => (v == null ? "—" : v < 0 ? "Sensor error" : `${Math.round(v)}%`);

// Moves plain HTML labels (outside the canvas) to where their 3D points appear on screen, every frame
function LabelTracker({ points, els }) {
  const v = useRef(new THREE.Vector3());
  useFrame(({ camera, size }) => {
    points.forEach((p, i) => {
      const el = els.current[i];
      if (!el) return;
      v.current.set(p[0], p[1], p[2]).project(camera);
      const x = (v.current.x * 0.5 + 0.5) * size.width;
      const y = (-v.current.y * 0.5 + 0.5) * size.height;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      el.style.opacity = v.current.z < 1 ? "1" : "0";
    });
  });
  return null;
}

// OrbitControls blocks all touch scrolling; let vertical swipes scroll the page, sideways drags turn the view
function LetPageScroll() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const id = setTimeout(() => { gl.domElement.style.touchAction = "pan-y"; }, 0);
    return () => clearTimeout(id);
  }, [gl]);
  return null;
}

// Keep the whole site in view on any shape of screen: step the camera back when the view is narrow
const TARGET_ARR = [0, 0.3, 0];
const TARGET = new THREE.Vector3(...TARGET_ARR);
function FitCamera({ halfWidth = 4, halfHeight = 3.1 }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const aspect = size.width / Math.max(1, size.height);
    const d = Math.max(halfHeight / t, halfWidth / (t * aspect));
    const dir = camera.position.clone().sub(TARGET).normalize();
    camera.position.copy(TARGET).addScaledVector(dir, d);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, halfWidth, halfHeight]);
  return null;
}

const Y = -1.5; // whole site sits a little below the orbit centre

export default function SiteScene({ overhead, ground, motorOn, low, high, gmin, height = 380 }) {
  const OH = { x: 2.3, base: 2.1, h: 1.5 };
  const G = { x: -2.4, h: 1.3 };
  const els = useRef([]);
  const labels = [
    { pos: [OH.x, Y + OH.base + OH.h + 0.75, 0], title: "Overhead tank", value: pct(overhead) },
    { pos: [G.x, Y + G.h + 0.75, 0], title: "Ground tank", value: pct(ground) },
    { pos: [0, Y + 1.15, 0.7], title: "Motor", value: motorOn ? "ON" : "OFF", tone: motorOn ? "on" : "off" },
  ];
  return (
    <div className="scene" style={{ height: `min(${height}px, 85vw)` }}>
      <Canvas camera={{ position: [0.4, 2.7, 8.6], fov: 40 }} dpr={[1, 2]}>
        <FitCamera />
        <SceneSky />
        <hemisphereLight args={["#cfe8ff", "#1b2b38", 0.7]} />
        <directionalLight position={[4, 8, 5]} intensity={1.4} />
        <ambientLight intensity={0.25} />
        <LabelTracker points={labels.map((l) => l.pos)} els={els} />
        <group position-y={Y}>
          <Floor />
          <Tank position={[G.x, 0, 0]} radius={0.85} height={G.h} level={ground} low={gmin} />
          <SensorNode position={[G.x, G.h + 0.08, 0]} />
          <Motor position={[0, 0, 0.7]} on={motorOn} />
          <Stand position={[OH.x, 0, 0]} height={OH.base} />
          <Tank position={[OH.x, OH.base + 0.04, 0]} radius={0.75} height={OH.h} level={overhead} low={low} high={high} />
          <SensorNode position={[OH.x, OH.base + OH.h + 0.12, 0]} />
          {/* suction: ground tank -> pump inlet */}
          <Pipe flowing={motorOn} points={[[G.x + 0.5, 0.25, 0.3], [G.x + 1.2, 0.2, 0.7], [-0.4, 0.36, 0.7], [0.66, 0.36, 0.7]]} />
          {/* delivery: pump outlet -> up -> into the overhead tank */}
          <Pipe flowing={motorOn} points={[[0.38, 0.72, 0.7], [0.4, 1.2, 0.7], [1.2, OH.base + OH.h + 0.35, 0.6], [OH.x - 0.3, OH.base + OH.h + 0.35, 0.2], [OH.x - 0.3, OH.base + OH.h - 0.1, 0.1]]} />
        </group>
        <OrbitControls target={TARGET_ARR} enablePan={false} enableZoom={false} minPolarAngle={0.5} maxPolarAngle={1.45} />
        <LetPageScroll />
      </Canvas>
      {labels.map((l, i) => (
        <div key={l.title} ref={(el) => (els.current[i] = el)} className={`scene-label floating ${l.tone || ""}`}>
          <div className="scene-label-value">{l.value}</div>
          <div className="scene-label-title">{l.title}</div>
        </div>
      ))}
    </div>
  );
}
