// Help: an animated 3D scene that walks through one role's work, one highlighted step at a time.
import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ROLES } from "../../roles.js";
import { Safe3D } from "../three/SiteScene.jsx";
import {
  Board, Bubble, CheckMark, ClockProp, FirmwareBlock, Floor, Laptop, Person,
  QueueCards, Router, SceneSky, Spot,
} from "../three/parts.jsx";
import RealisticSite from "../three/site/RealisticSite.jsx";
import { Reflections } from "../three/site/Surroundings.jsx";

// ---------- steps for each login ----------
const TOURS = {
  developer: [
    { title: "Select the device type", text: "Choose Sensor node or Motor controller node.", focus: ["types"], cam: [-1.5, 2.4, 4.2], look: [-2.2, 0.2, 0] },
    { title: "Device ID", text: "Type the ID, or connect the board by USB and let the app read it from the chip (MC-xxxxxx or SN-xxxxxx).", focus: ["pcb"], cam: [2.4, 2, 3.4], look: [2.4, 0.2, 0], s: { glow: true } },
    { title: "Code generated", text: "The app fills the device ID into the matching .ino template.", focus: ["laptop"], cam: [0, 2, 3.4], look: [0, 0.4, 0], s: { code: true } },
    { title: "Firmware built", text: "The code is compiled into a firmware file (.bin).", focus: ["laptop"], cam: [0, 2.2, 3.8], look: [0, 0.7, 0], s: { code: true, bin: true } },
    { title: "Firmware flows into the PCB", text: "Upload it over USB straight from the browser (Chrome or Edge), or download the .bin and flash it.", focus: ["pcb", "laptop"], cam: [1.2, 3, 5], look: [1.2, 0.2, 0], s: { flash: true, glow: true, bin: true } },
    { title: "Saved to the device list", text: "The device appears as “Programmed — not assigned”, ready for a technician.", focus: ["done"], cam: [2, 2.6, 4.2], look: [2.4, 0.5, -1], s: { saved: true, glow: true } },
  ],
  technician: [
    { title: "Create and register the user", text: "Enter the owner's email ID and password. They use these to log in.", focus: ["person"], cam: [-2.6, 2, 4.4], look: [-3.2, 0.6, 1] },
    { title: "Mount the sensor, wire the motor", text: "Sensor at least 25 cm above the overflow level, beam clear of pipe and walls. Motor on Relay 1 with a fuse or MCB. Fit the LoRa antennas before power-on.", focus: ["motor", "ohTank"], cam: [1.4, 3.4, 6], look: [1.2, 1, 0] },
    { title: "Place the sensor nodes", text: "One on the ground-level tank and one on the overhead tank. Enter tank height and sensor offset, then calibrate.", focus: ["gTank", "ohTank"], cam: [0, 4, 7.4], look: [0, 1.2, 0] },
    { title: "Link the motor controller", text: "Link it to both tank sensors and assign the relays: Relay 1 = motor, Relay 2 = second motor, valve or spare.", focus: ["ctrl"], cam: [1.3, 1.5, 3.7], look: [0.9, 0.35, 1.6], s: { relay1: true } },
    { title: "Write Wi-Fi and thresholds", text: "By USB (first setup or no Wi-Fi) or OTA over Wi-Fi. The controller saves it and starts at once.", focus: ["laptop", "router"], cam: [0.6, 2.6, 6.4], look: [0.6, 0.4, 2.2], s: { waves: true } },
    { title: "On-site test run", text: "Check each sensor's distance and signal, toggle the relays, then run the motor.", focus: ["motor"], cam: [0.6, 2.6, 5], look: [0, 0.6, 0.8], s: { motor: true, oh: 70, relay1: true } },
    { title: "It runs on its own", text: "The motor starts below LOW and stops when the tank is full. Save: the devices move to this user.", focus: ["ohTank"], cam: [2.6, 3.6, 5.6], look: [2.3, 2.4, 0], s: { oh: 100 } },
  ],
  supporter: [
    { title: "A request arrives", text: "A technician raises a request (user, device ID, problem). It lands in your queue.", focus: ["queue", "tech"], cam: [-2.4, 2.4, 4.4], look: [-2.4, 0.4, 0], s: { incoming: true } },
    { title: "Open that user's setup", text: "See their devices, tank levels, thresholds and command history.", focus: ["site"], cam: [2.2, 3.4, 6], look: [2.2, 1, 0] },
    { title: "Fix it", text: "Create the user, add or correct device IDs, or change tank and motor levels.", focus: ["ctrl"], cam: [1, 2, 3.4], look: [1, 0.4, 1.4], s: { relay1: true, motor: true } },
    { title: "Mark it resolved", text: "The technician sees it resolved in their requests.", focus: ["check"], cam: [-1, 2.4, 4.4], look: [-1, 0.8, 1.6], s: { check: true } },
  ],
  owner: [
    { title: "Your tanks, live", text: "The 3D tanks show the live water level in %. The overhead tank fills and empties as water is pumped and used.", focus: ["ohTank"], cam: [2.4, 3.6, 5.8], look: [2.3, 2.4, 0], s: { cycle: true } },
    { title: "Motor ON / OFF", text: "The 3D motor shows if it's running and for how long. Use the ON / OFF switch at the top right of the motor card.", focus: ["motor"], cam: [0.4, 2, 3.6], look: [0, 0.4, 0.7], s: { motor: true, oh: 60 } },
    { title: "Set a schedule", text: "Pick a time to turn the motor ON and a time to turn it OFF. Up to 4 schedules.", focus: ["clock"], cam: [-3, 2.2, 4.4], look: [-3.6, 0.7, 1.6], s: { clock: true } },
    { title: "Tank full: motor stops", text: "The motor always stops when the overhead tank is full, whatever the schedule or button says.", focus: ["ohTank"], cam: [2.4, 3.6, 5.8], look: [2.3, 2.4, 0], s: { oh: 100 } },
    { title: "Ground tank low: motor waits", text: "If the ground tank is below its minimum, the motor will not run, to protect the pump.", focus: ["gTank"], cam: [-1.8, 2.4, 4.6], look: [-2.4, 0.6, 0], s: { g: 8 } },
    { title: "Raise an issue", text: "Something wrong? Send a help request to your technician from Help requests.", focus: ["bubble"], cam: [3.4, 2, 4.6], look: [3.6, 0.9, 2] },
  ],
};

// ---------- camera that glides to each step ----------
function CameraRig({ cam, look }) {
  const { camera } = useThree();
  const target = useRef(new THREE.Vector3(...look));
  useFrame((_, dt) => {
    const k = Math.min(1, dt * 2.2);
    camera.position.lerp(new THREE.Vector3(...cam), k);
    target.current.lerp(new THREE.Vector3(...look), k);
    camera.lookAt(target.current);
  });
  return null;
}

// Overhead level that rises and falls by itself (owner step 1)
function useCycle(on) {
  const [v, setV] = useState(30);
  useEffect(() => {
    if (!on) return undefined;
    setV(90);
    const t = setInterval(() => setV((x) => (x > 50 ? 25 : 90)), 2600);
    return () => clearInterval(t);
  }, [on]);
  return v;
}

// Where the camera goes for each thing a step can point at. The owner, technician and supporter helps all use the same
// realistic site as the 3D view (apartment block, roof tank, underground tank, pump set, control panel), so what you
// learn in Help is what you see on the dashboard. Props (people, laptop, router...) stand on the lawn at the left.
const PX = -11.2;                                                   // the "workbench" area on the lawn
const WIDE = { cam: [3.2, 6.2, 17.5], look: [-0.7, 3.3, 0] };
const AT = {
  ohTank: { cam: [6.8, 8.6, 9.5], look: [3.2, 7.5, -0.8], mark: [3.2, 7.7, -0.8], r: 1.5 },
  gTank: { cam: [-4.2, 1.2, 8], look: [-5.9, -1.2, 1], mark: [-5.9, -1.3, 1.9], r: 1.9 },
  motor: { cam: [0.4, 2.8, 6], look: [-1.5, 0.9, 0.7], mark: [-1.55, 0.95, 0.7], r: 1.0 },
  ctrl: { cam: [4.6, 2.2, 5.6], look: [4.6, 0.8, 1.5], mark: [4.6, 0.75, 1.7], r: 0.8 },
  site: WIDE,
  person: { cam: [-9.5, 2.2, 6.2], look: [PX - 1.2, 0.8, 1], mark: null },
  tech: { cam: [-9.5, 2.2, 6.2], look: [PX - 1.2, 0.8, 1], mark: null },
  laptop: { cam: [-8.6, 2.4, 6], look: [PX + 0.4, 0.5, 1.1], mark: null },
  router: { cam: [-7.6, 2.4, 6], look: [PX + 1.8, 0.5, 1.2], mark: null },
  clock: { cam: [-9.2, 2.2, 6.2], look: [PX - 1.2, 0.8, 1], mark: null },
  bubble: { cam: [-7.2, 2.6, 6.6], look: [PX + 0.3, 0.9, 1.2], mark: null },
  queue: { cam: [-9.5, 2.2, 6.2], look: [PX - 1.2, 0.6, 1], mark: null },
  check: { cam: [-8.4, 2.4, 6], look: [PX + 0.6, 0.8, 1.2], mark: null },
};
// the camera for a step: the developer's tour is authored by hand, the others follow what the step points at
function aim(role, step) {
  if (role === "developer") return { cam: step.cam, look: step.look };
  const sites = step.focus.filter((k) => AT[k] && AT[k].mark);
  const props = step.focus.filter((k) => AT[k] && !AT[k].mark);
  if (sites.length > 1 || (sites.length && props.length)) return WIDE;
  if (props.length > 1) return { cam: [-7.6, 2.8, 6.6], look: [PX + 0.6, 0.6, 1.1] };
  return AT[step.focus[0]] || WIDE;
}

// a pulsing ring that faces the camera, around whatever the step is about
function Beacon({ active, color, at, r }) {
  const g = useRef(), m = useRef(), m2 = useRef();
  useFrame(({ clock, camera }) => {
    if (!g.current) return;
    g.current.quaternion.copy(camera.quaternion);
    const t = clock.getElapsedTime();
    const k = active ? 1 + Math.sin(t * 3) * 0.06 : 0.0001;
    g.current.scale.lerp(new THREE.Vector3(k, k, k), 0.12);
    if (m.current) m.current.opacity = active ? 0.95 : 0;
    if (m2.current) m2.current.opacity = active ? 0.12 + Math.sin(t * 3) * 0.05 : 0;
  });
  return (
    <group position={at}>
      <group ref={g}>
        <mesh renderOrder={20}><torusGeometry args={[r, 0.045, 12, 72]} /><meshBasicMaterial ref={m} color={color} transparent depthTest={false} /></mesh>
        <mesh renderOrder={19}><circleGeometry args={[r, 48]} /><meshBasicMaterial ref={m2} color={color} transparent depthTest={false} /></mesh>
      </group>
    </group>
  );
}

// Overhead level that rises and falls by itself (owner step 1)
function Site({ s, f, color }) {
  const cycled = useCycle(!!s.cycle);
  const oh = s.cycle ? cycled : s.oh ?? 45;
  const big = typeof window !== "undefined" && window.innerWidth >= 760;
  return (
    <>
      <RealisticSite overhead={oh} ground={s.g ?? 75} motorOn={!!s.motor} low={30} high={95} gmin={20} shadows={big} />
      {["ohTank", "gTank", "motor", "ctrl"].map((k) => <Beacon key={k} active={f(k)} color={color} at={AT[k].mark} r={AT[k].r} />)}
    </>
  );
}

function Stage({ role, step }) {
  const s = step.s || {};
  const color = ROLES[role].color;
  const f = (k) => step.focus.includes(k);

  if (role === "developer") {
    return (
      <>
        <Reflections />
        <mesh position={[0, -0.06, 0]} receiveShadow><boxGeometry args={[9.5, 0.1, 4.2]} /><meshStandardMaterial color="#8a6a48" roughness={0.65} /></mesh>
        <Spot active={f("types")} color={color} radius={1.3} position={[-2.2, 0, 0]}>
          <Board position={[0, 0, 0.6]} color="#1f7a4a" />
          <Board position={[0, 0, -0.6]} color="#2d5fa8" />
        </Spot>
        <Spot active={f("laptop")} color={color} radius={1} position={[0, 0, 0]}>
          <Laptop screenText={!!s.code} />
          <FirmwareBlock shown={!!s.bin} position={[0, 0.7, 0.2]} />
        </Spot>
        <Spot active={f("pcb")} color={color} radius={0.8} position={[2.4, 0, 0]}>
          <Board glow={!!s.glow} color="#2d5fa8" />
        </Spot>
        <Spot active={f("done")} color={color} radius={0.7} position={[2.4, 0, -1.3]}>
          <CheckMark shown={!!s.saved} />
        </Spot>
      </>
    );
  }
  // the three site roles: the realistic site, plus props on the lawn at the left
  const lawn = (x, z = 1) => [PX + x, 0.02, z];
  return (
    <>
      <Site s={s} f={f} color={color} />
      {role === "technician" && (
        <>
          <Spot active={f("person")} color={color} radius={0.6} position={lawn(-1.6)}><Person color={color} /></Spot>
          <Spot active={f("laptop")} color={color} radius={0.8} position={lawn(0.4, 1.2)}><Laptop screenText={!!s.waves} /></Spot>
          <Spot active={f("router")} color={color} radius={0.6} position={lawn(1.9, 1.3)}><Router waves={!!s.waves} /></Spot>
        </>
      )}
      {role === "supporter" && (
        <>
          <Spot active={f("tech")} color="#22a55b" radius={0.6} position={lawn(-1.8)}><Person color="#22a55b" /></Spot>
          <Spot active={f("queue")} color={color} radius={0.9} position={lawn(0, 1)}><QueueCards incoming={!!s.incoming} /></Spot>
          <Spot active={f("check")} color={color} radius={0.7} position={lawn(1.9, 1.2)}><CheckMark shown={!!s.check} /></Spot>
        </>
      )}
      {role === "owner" && (
        <>
          <Spot active={f("clock")} color={color} radius={0.7} position={lawn(-1.2, 1.2)}><ClockProp spinning={!!s.clock} /></Spot>
          <Spot active={f("bubble")} color={color} radius={0.7} position={lawn(1.2, 1.3)}>
            <Person color={color} />
            <Bubble position={[0.5, 0.6, 0]} />
          </Spot>
        </>
      )}
    </>
  );
}

export default function HelpTour({ role, onClose }) {
  const steps = TOURS[role];
  const [i, setI] = useState(0);
  const step = steps[i];
  const last = i === steps.length - 1;
  const big = typeof window !== "undefined" && window.innerWidth >= 760;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(steps.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, steps.length]);

  return (
    <div className="tour-backdrop" role="dialog" aria-modal="true" aria-label={`${ROLES[role].label} help`}>
      <div className="tour" style={{ "--role": ROLES[role].color }}>
        <div className="tour-scene">
          <Safe3D fallback={<div className="tour-fallback">3D isn't available in this browser. The steps below still explain each part.</div>}>
            <Canvas camera={{ position: aim(role, step).cam, fov: role === "developer" ? 45 : 34, near: 0.5, far: 400 }} dpr={[1, 1.75]}
              shadows={big ? "soft" : false} onCreated={({ gl }) => { gl.toneMappingExposure = 1.05; }}>
              {role === "developer" ? (
                <>
                  <SceneSky />
                  <hemisphereLight args={["#cfe8ff", "#1b2b38", 0.75]} />
                  <directionalLight position={[4, 8, 5]} intensity={1.6} castShadow={big} />
                  <ambientLight intensity={0.25} />
                  <Floor size={16} />
                </>
              ) : null}
              <Stage role={role} step={step} />
              <CameraRig cam={aim(role, step).cam} look={aim(role, step).look} />
            </Canvas>
          </Safe3D>
          <button className="tour-close" onClick={onClose} aria-label="Close help">✕</button>
        </div>
        <div className="tour-panel">
          <div className="tour-dots">
            {steps.map((_, k) => (
              <button key={k} className={k === i ? "dot-btn active" : "dot-btn"} onClick={() => setI(k)} aria-label={`Step ${k + 1}`} />
            ))}
          </div>
          <div className="muted small">{ROLES[role].label} help · step {i + 1} of {steps.length}</div>
          <h2>{step.title}</h2>
          <p>{step.text}</p>
          <div className="row">
            <button className="ghost" onClick={() => setI(i - 1)} disabled={i === 0}>Back</button>
            <div className="grow" />
            {last ? <button onClick={onClose}>Done</button> : <button onClick={() => setI(i + 1)}>Next</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
