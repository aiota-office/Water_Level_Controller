// Help: an animated 3D scene that walks through one role's work, one highlighted step at a time.
import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ROLES } from "../../roles.js";
import { Safe3D } from "../three/SiteScene.jsx";
import {
  Board, Bubble, CheckMark, ClockProp, ControllerBox, FirmwareBlock, Floor, Laptop, Motor, Person, Pipe,
  QueueCards, Router, SceneSky, SensorNode, Spot, Stand, Tank,
} from "../three/parts.jsx";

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
    { title: "Motor ON / OFF", text: "The 3D motor shows if it's running and for how long. Use the ON and OFF buttons to switch it.", focus: ["motor"], cam: [0.4, 2, 3.6], look: [0, 0.4, 0.7], s: { motor: true, oh: 60 } },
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

function Site({ s, f, color, x = 0, scale = 1 }) {
  const cycled = useCycle(!!s.cycle);
  const oh = s.cycle ? cycled : s.oh ?? 45;
  const g = s.g ?? 75;
  return (
    <group position-x={x} scale={scale}>
      <Spot active={f("gTank")} color={color} radius={1.1} position={[-2.4, 0, 0]}>
        <Tank radius={0.8} height={1.2} level={g} low={20} />
        <SensorNode position-y={1.28} />
      </Spot>
      <Spot active={f("motor")} color={color} radius={0.9} position={[0, 0, 0.7]}>
        <Motor on={!!s.motor} />
      </Spot>
      <Spot active={f("ohTank")} color={color} radius={1.1} position={[2.3, 0, 0]}>
        <Stand height={1.9} />
        <Tank position-y={1.94} radius={0.7} height={1.3} level={oh} low={30} high={95} />
        <SensorNode position-y={3.32} />
      </Spot>
      <Pipe flowing={!!s.motor} points={[[-1.9, 0.25, 0.3], [-1, 0.2, 0.7], [-0.4, 0.36, 0.7], [0.66, 0.36, 0.7]]} />
      <Pipe flowing={!!s.motor} points={[[0.38, 0.72, 0.7], [0.4, 1.2, 0.7], [1.3, 3.6, 0.5], [2.1, 3.6, 0.1], [2.1, 3.0, 0.1]]} />
    </group>
  );
}

function Stage({ role, step }) {
  const s = step.s || {};
  const color = ROLES[role].color;
  const f = (k) => step.focus.includes(k);

  if (role === "developer") {
    return (
      <>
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
        <Pipe flowing={!!s.flash} color="#3a4652" radius={0.03} points={[[0.6, 0.05, 0.2], [1.2, 0.02, 0.5], [1.95, 0.05, 0.1]]} />
        <Spot active={f("done")} color={color} radius={0.7} position={[2.4, 0, -1.3]}>
          <CheckMark shown={!!s.saved} />
        </Spot>
      </>
    );
  }
  if (role === "technician") {
    return (
      <>
        <Spot active={f("person")} color={color} radius={0.6} position={[-3.6, 0, 1.2]}><Person color={color} /></Spot>
        <Site s={s} f={f} color={color} />
        <Spot active={f("ctrl")} color={color} radius={0.7} position={[0.9, 0, 1.6]}>
          <ControllerBox relay1={!!s.relay1} />
        </Spot>
        <Spot active={f("laptop")} color={color} radius={0.8} position={[-0.9, 0, 2.4]}><Laptop screenText={!!s.waves} /></Spot>
        <Spot active={f("router")} color={color} radius={0.6} position={[2.2, 0, 2.4]}><Router waves={!!s.waves} /></Spot>
      </>
    );
  }
  if (role === "supporter") {
    return (
      <>
        <Spot active={f("tech")} color="#22a55b" radius={0.6} position={[-4, 0, 0.4]}><Person color="#22a55b" /></Spot>
        <Spot active={f("queue")} color={color} radius={0.9} position={[-2.4, 0, 0]}><QueueCards incoming={!!s.incoming} /></Spot>
        <Spot active={f("site")} color={color} radius={2.4} position={[2.4, 0, 0]}>
          <Site s={s} f={() => false} color={color} scale={0.6} />
        </Spot>
        <Spot active={f("ctrl")} color={color} radius={0.7} position={[1, 0, 1.4]}><ControllerBox relay1={!!s.relay1} /></Spot>
        <Spot active={f("check")} color={color} radius={0.7} position={[-1, 0, 1.6]}><CheckMark shown={!!s.check} /></Spot>
      </>
    );
  }
  return (
    <>
      <Site s={s} f={f} color={color} />
      <Spot active={f("clock")} color={color} radius={0.7} position={[-3.6, 0, 1.6]}><ClockProp spinning={!!s.clock} /></Spot>
      <Spot active={f("bubble")} color={color} radius={0.7} position={[3.6, 0, 2]}>
        <Person color={color} />
        <Bubble position={[0.5, 0.6, 0]} />
      </Spot>
    </>
  );
}

export default function HelpTour({ role, onClose }) {
  const steps = TOURS[role];
  const [i, setI] = useState(0);
  const step = steps[i];
  const last = i === steps.length - 1;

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
            <Canvas camera={{ position: step.cam, fov: 45 }} dpr={[1, 2]}>
              <SceneSky />
              <hemisphereLight args={["#cfe8ff", "#1b2b38", 0.75]} />
              <directionalLight position={[4, 8, 5]} intensity={1.4} />
              <ambientLight intensity={0.25} />
              <Floor size={16} />
              <Stage role={role} step={step} />
              <CameraRig cam={step.cam} look={step.look} />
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
