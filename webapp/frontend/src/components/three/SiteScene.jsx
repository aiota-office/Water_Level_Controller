// The owner's site in 3D (digital twin): an apartment block with a roof tank, an underground tank, the pump set and the pipework,
// all driven by the live levels and the motor state. Used on the landing page, the owner's dashboard and the technician's user page.
import { Component, useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import RealisticSite from "./site/RealisticSite.jsx";

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGL2RenderingContext && c.getContext("webgl2"));      // the 3D library needs WebGL 2 (iOS 15+, Android Chrome)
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
const TARGET_ARR = [-0.7, 3.3, 0];
const TARGET = new THREE.Vector3(...TARGET_ARR);
function FitCamera({ halfWidth = 8.4, halfHeight = 6.6 }) {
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

export default function SiteScene({ overhead, ground, motorOn, low, high, gmin, height = 380 }) {
  const els = useRef([]);
  // soft shadows only where there is room for them (not on small phones)
  const big = typeof window !== "undefined" && window.innerWidth >= 760;
  const labels = [
    { pos: [4.75, 8.15, -0.8], title: "Overhead tank", value: pct(overhead) },
    { pos: [-7.1, 1.7, 1.0], title: "Ground tank", value: pct(ground) },
    { pos: [-1.0, 2.15, 0.7], title: "Motor", value: motorOn ? "ON" : "OFF", tone: motorOn ? "on" : "off" },
  ];
  return (
    <div className="scene scene-site" style={{ height: `min(${height}px, 85vw)` }}>
      <div className="scene-loading" aria-hidden="true"><span className="scene-spin" />Loading 3D view…</div>
      <Canvas camera={{ position: [3.2, 6.0, 17], fov: 34, near: 0.5, far: 400 }} dpr={[1, big ? 1.75 : 1.4]} shadows={big ? "soft" : false}
        onCreated={({ gl }) => { gl.toneMappingExposure = 1.05; }}>
        <FitCamera />
        <LabelTracker points={labels.map((l) => l.pos)} els={els} />
        <RealisticSite overhead={overhead} ground={ground} motorOn={motorOn} low={low} high={high} gmin={gmin} shadows={big} />
        <OrbitControls target={TARGET_ARR} enablePan={false} enableZoom={false} enableDamping
          minPolarAngle={1.2} maxPolarAngle={1.6} minAzimuthAngle={-0.5} maxAzimuthAngle={0.8} />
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
