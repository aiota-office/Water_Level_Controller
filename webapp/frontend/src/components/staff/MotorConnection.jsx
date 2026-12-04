// How the controller switches the motor: direct, through a contactor coil, or by "pressing" a starter kit's
// START / STOP buttons. Each choice shows its wiring steps; the choice is written to the controller as
// SET MOTORTYPE (+ SET PULSE for a starter). Needs motor controller firmware 0.2.1 or newer.
import Icon from "../Icon.jsx";
import { Slider } from "./ConfigPanel.jsx";

export const MOTOR_TYPES = {
  direct: {
    title: "Direct, no starter",
    fits: "Small single-phase motor, up to 1 HP (about 750 W)",
    icon: "bolt",
    relays: ["Relay 1: stays ON while the motor runs", "Relay 2: spare"],
    steps: [
      "Switch off the mains and the motor's MCB.",
      "Put a fuse or MCB (6 to 10 A) in the motor's live (phase) wire.",
      "Live from the MCB to Relay 1 COM, and Relay 1 NO to the motor. Neutral and earth go straight to the motor.",
      "Check the motor's running current is well under the relay's rating (10 A, 250 V AC). A motor draws several times more when starting, so keep this to small motors.",
      "Test with a lamp in place of the motor first, then connect the motor.",
    ],
  },
  contactor: {
    title: "Contactor",
    fits: "Bigger or three-phase motor switched by a contactor, no push-button starter",
    icon: "shield",
    relays: ["Relay 1: holds the contactor coil ON while the motor runs", "Relay 2: spare"],
    steps: [
      "Switch off the mains and the motor's MCB.",
      "The contactor switches the motor's power. The relay only switches the contactor's coil.",
      "Coil supply to Relay 1 COM, Relay 1 NO to coil terminal A1, and A2 back to the supply's other side.",
      "Keep the overload relay's NC contact (95-96) in the coil line, so an overload drops the contactor.",
      "Check the coil voltage on the contactor's label (230 V and 415 V coils are different) and wire that supply.",
      "Test: Motor ON pulls the contactor in, Motor OFF releases it.",
    ],
  },
  starter: {
    title: "Starter kit (START / STOP buttons)",
    fits: "DOL or star-delta starter you start with a green button and stop with a red one",
    icon: "play",
    relays: ["Relay 1: START, a short press", "Relay 2: STOP, a short press (no longer spare)"],
    steps: [
      "Switch off the mains and open the starter's push-button box.",
      "START (green, normally open): connect Relay 1 COM and NO across the START button's two terminals, in parallel. A pulse on Relay 1 is the same as pressing START.",
      "STOP (red, normally closed): break one wire to the STOP button and put Relay 2 COM and NC in series with it. A pulse on Relay 2 is the same as pressing STOP. With the controller unpowered the circuit stays closed, so the starter still works by hand.",
      "Leave the starter's own overload relay and no-volt release as they are.",
      "Set the press length: 1 s works for most DOL starters; star-delta starters may need 1.5 to 2 s to latch.",
      "Test: Motor ON latches the starter, Motor OFF drops it, and the starter's own buttons still work by hand.",
    ],
    note: "The controller can't tell if someone presses the starter's buttons by hand, or if a power cut drops the starter: it assumes the motor is in the state it last commanded. At power-up it presses STOP once, so both agree the motor is OFF.",
  },
};

// Firmware 0.2.1 added SET MOTORTYPE / SET PULSE. Older firmware always switches Relay 1 directly.
export function supportsMotorType(fw) {
  const [a, b, c] = String(fw || "").split(".").map((x) => parseInt(x, 10));
  if (Number.isNaN(a)) return null; // unknown (never reported)
  return a > 0 || b > 2 || (b === 2 && (c || 0) >= 1);
}

// Commands that put the controller in this mode, for the firmware it runs.
// Returns { cmds, problem }: problem = a plain sentence when the chosen mode can't be written.
export function motorPlan(type, pulseMs, fw) {
  const t = type || "direct";
  const ok = supportsMotorType(fw);
  if (ok === false) {
    // Direct and contactor already work on old firmware (Relay 1 held ON): nothing to send
    if (t !== "starter") return { cmds: [], problem: "" };
    return { cmds: [], problem: `This controller runs firmware ${fw}. A starter kit needs firmware 0.2.1 or newer: re-flash it (Developer, New firmware) and write again. Everything else was written.` };
  }
  if (ok === null && t !== "starter") return { cmds: [], problem: "" }; // unknown firmware: don't risk a refused line
  const cmds = [`SET MOTORTYPE ${t.toUpperCase()}`];
  if (t === "starter") cmds.push(`SET PULSE ${pulseMs || 1000}`);
  return { cmds, problem: "" };
}

export function motorCommands(type, pulseMs, fw) {
  return motorPlan(type, pulseMs, fw).cmds;
}

export default function MotorConnection({ type = "direct", pulseMs = 1000, onChange }) {
  const m = MOTOR_TYPES[type] || MOTOR_TYPES.direct;
  return (
    <div className="motor-conn">
      <div className="motor-conn-options" role="radiogroup" aria-label="How the motor is switched">
        {Object.entries(MOTOR_TYPES).map(([k, v]) => (
          <button key={k} type="button" role="radio" aria-checked={type === k}
            className={`motor-conn-option ${type === k ? "active" : ""}`} onClick={() => onChange({ type: k, pulseMs })}>
            <Icon name={v.icon} size={20} />
            <strong>{v.title}</strong>
            <span className="muted small">{v.fits}</span>
          </button>
        ))}
      </div>
      <div className="motor-conn-guide">
        <div className="motor-conn-relays">
          {m.relays.map((r) => <span key={r} className="chip-static"><Icon name="chip" size={13} /> {r}</span>)}
        </div>
        <h3>Wiring: {m.title.toLowerCase()}</h3>
        <ol className="motor-conn-steps">{m.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        {type === "starter" && (
          <Slider label="Press length (START and STOP)" value={pulseMs} min={200} max={3000} step={100} unit=" ms"
            onChange={(v) => onChange({ type, pulseMs: Math.round(v / 100) * 100 })} />
        )}
        {m.note && <p className="muted small">{m.note}</p>}
        <p className="muted small">Needs motor controller firmware 0.2.1 or newer. Older firmware answers “unknown key” and keeps switching Relay 1 directly.</p>
      </div>
    </div>
  );
}
