// "Motor controller" card, laid out like the Sensor nodes card: who it is, what the board says now,
// and buttons to switch the motor or read it over USB. Over Wi-Fi when the controller reports, else over USB.
import { useState } from "react";
import { api } from "../../api.js";
import { usbLink } from "../../lib/usbLink.js";
import { Msg, Online, fmtTime } from "../common.jsx";
import Icon from "../Icon.jsx";
import UsbBar from "./UsbBar.jsx";

// The right controller on USB: the chosen port, or any other USB port that has it
export async function controllerOnUsb(deviceId) {
  let j = await usbLink.status();
  if (j.deviceId?.toUpperCase() !== deviceId) j = (await usbLink.findBoard(deviceId)) || j;
  if (j.deviceId?.toUpperCase() !== deviceId) {
    throw new Error(`${deviceId} isn't on USB (the board on the chosen port is ${j.deviceId || "not answering"}). Plug the controller into this PC.`);
  }
  return j;
}

const lvl = (s) => (!s ? "—" : !s.online ? "offline" : s.level < 0 ? "sensor error" : `${Math.round(s.level)}%`);

// Same interlocks as the firmware (controlLogic): why a start request didn't start the motor
function whyNotStarted(j) {
  const th = j.thresholds || {};
  const ss = j.sensors || [];
  const oh = ss.find((s) => String(s.type).toUpperCase().startsWith("O"));
  const gr = ss.find((s) => String(s.type).toUpperCase().startsWith("G"));
  if (j.motor?.fault) return `there's a fault (${j.motor.fault}). Fix it, then send FAULT RESET from the On-site test.`;
  if (!oh) return "no overhead sensor is linked to this controller.";
  if (!oh.online) return `the overhead sensor ${oh.id} is offline (not heard over LoRa).`;
  if (oh.level < 0) return `the overhead sensor ${oh.id} has a sensor error (no reading). Check what is in front of it and its wiring, then press “Read from sensor” below.`;
  if (oh.level >= th.ohHigh) return `the overhead tank is already full (${Math.round(oh.level)}%, OFF at ${th.ohHigh}%).`;
  if (gr && !gr.online) return `the ground sensor ${gr.id} is offline.`;
  if (gr && gr.level >= 0 && gr.level <= th.gndMin) return `the ground tank is low (${Math.round(gr.level)}%, minimum ${th.gndMin}%): dry-run protection.`;
  return `it's waiting for the minimum OFF time (${th.minOffMin} min after the last stop or power-up). It starts by itself when that's over.`;
}

export default function MotorQuick({ dev, reload }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);
  const [showUsb, setShowUsb] = useState(false);
  const st = dev.status || {};
  const m = st.motor || {};
  const th = st.thresholds || {};
  const sensors = st.sensors || [];
  const viaWifi = dev.online;

  async function readUsb() {
    const j = await controllerOnUsb(dev.device_id);
    await api(`/api/devices/${dev.device_id}/usb-status`, { method: "POST", body: j });
    reload?.();
    return j;
  }

  async function act(key, cmds, done) {
    setBusy(key); setMsg(null);
    try {
      if (key === "read") {
        const j = await readUsb();
        setMsg({ ok: true, text: `Read over USB: motor ${j.motor?.on ? "ON" : "OFF"}, ${(j.sensors || []).filter((s) => s.online).length} of ${(j.sensors || []).length} sensors heard.` });
      } else if (viaWifi) {
        for (const text of cmds) await api(`/api/devices/${dev.device_id}/commands`, { method: "POST", body: { text } });
        setMsg({ ok: true, text: `Sent over Wi-Fi. The controller picks it up within about 30 s.` });
      } else {
        await controllerOnUsb(dev.device_id);
        const r = await usbLink.send(cmds);
        const bad = r.results.filter((x) => !x.ok);
        if (bad.length) throw new Error(bad.map((x) => `${x.cmd}: ${x.reply}`).join("; "));
        await new Promise((ok) => setTimeout(ok, 1200)); // let the controller act on it, then look
        const j = await readUsb();
        const on = !!j.motor?.on;
        if (key === "on") setMsg(on ? { ok: true, text: "Motor is running (manual run: stops by itself after 20 min or when the tank is full)." }
          : { ok: false, text: `The controller didn't start the motor: ${whyNotStarted(j)}` });
        else if (key === "off") setMsg(on ? { ok: false, text: "The controller still reports the motor ON. Press Read from controller in a moment." }
          : { ok: true, text: "Motor is OFF. Automatic control is paused for 60 min (press Back to auto to resume now)." });
        else setMsg({ ok: true, text: `Back to automatic control. Motor is ${on ? "ON" : "OFF"}.` });
      }
    } catch (e) {
      setMsg({ ok: false, text: e.message });
      setShowUsb(true);
    }
    setBusy("");
  }

  const B = (key, icon, label) => (busy === key ? <><span className="spinner sm" /> {label}…</> : <><Icon name={icon} size={16} /> {label}</>);
  const oh = sensors.find((s) => s.type === "O");
  const gr = sensors.find((s) => s.type === "G");
  const mode = m.fault ? "Fault" : m.mode === "PAUSED" ? "Auto paused (manual OFF)" : m.reason === "MANUAL" && m.on ? "Manual run" : "Automatic";
  return (
    <section className="card">
      <div className="card-head"><h2>Motor controller</h2><span className="muted small">Motor buttons go over Wi-Fi when it reports, otherwise over USB</span></div>
      <div className="sensor-card">
        <div className="sensor-card-head">
          <span className="sensor-badge motor"><Icon name="chip" size={20} /></span>
          <div className="grow">
            <div className="row wrap"><strong className="mono">{dev.device_id}</strong><Online on={dev.online} usbAt={st.usb_at} rejected={dev.key_rejected} /></div>
            <div className="muted small">{dev.location ? `${dev.location} · ` : ""}fw {dev.fw_version || "—"} · last Wi-Fi report {dev.last_seen ? fmtTime(dev.last_seen) : "never"}{st.usb_at ? ` · read over USB ${fmtTime(st.usb_at)}` : ""}</div>
          </div>
          <div className={`sensor-level motor-state ${m.on ? "on" : ""}`}><strong>{m.on ? "ON" : "OFF"}</strong><small>motor</small></div>
        </div>

        <div className="board-readout">
          <div><small>Mode</small><strong className={m.fault ? "warn" : ""}>{mode}</strong></div>
          <div><small>Overhead tank</small><strong className={oh && (!oh.online || oh.level < 0) ? "warn" : ""}>{lvl(oh)}</strong></div>
          <div><small>Ground tank</small><strong className={gr && (!gr.online || gr.level < 0) ? "warn" : ""}>{gr ? lvl(gr) : "not fitted"}</strong></div>
          <div><small>Motor ON / OFF at</small><strong>{th.low != null ? `${th.low}% / ${th.high}%` : "—"}</strong></div>
          <div><small>Ground minimum</small><strong>{th.gmin != null ? `${th.gmin}%` : "—"}</strong></div>
          <div><small>Last change</small><strong>{m.reason && m.reason !== "-" ? m.reason : "—"}</strong></div>
          {m.fault && <div><small>Fault</small><strong className="warn">{m.fault}</strong></div>}
        </div>
        {m.mode === "PAUSED" && !m.on && (
          <div className="hint warn-hint">
            Automatic control is <strong>paused</strong> because Motor OFF was pressed: the motor won't start by itself
            (even below ON {th.low}%) until 60 min after that press. Press <strong>Back to auto</strong> to resume now.
          </div>
        )}
        <p className="muted small hint"><Icon name="info" size={14} /> Motor ON is a request: the controller starts only if the tanks allow it. Motor OFF stops it now and pauses automatic control for 60 min.</p>

        <div className="row wrap">
          <button disabled={!!busy} onClick={() => act("on", ["MOTOR ON"])}>{B("on", "play", "Motor ON")}</button>
          <button className="ghost danger-text" disabled={!!busy} onClick={() => act("off", ["MOTOR OFF"])}>{B("off", "stop", "Motor OFF")}</button>
          <button className="ghost" disabled={!!busy} onClick={() => act("auto", ["MODE AUTO"])}>{B("auto", "refresh", "Back to auto")}</button>
          <button className="ghost" disabled={!!busy} onClick={() => act("read")}>{B("read", "usb", "Read from controller")}</button>
          <button className="small-btn" onClick={() => setShowUsb(!showUsb)}>{showUsb ? "Hide USB settings" : "USB settings"}</button>
        </div>
        {!viaWifi && <div className="muted small">Not reporting over Wi-Fi yet, so these buttons use the USB cable to this PC.</div>}
        {showUsb && <UsbBar compact />}
        <Msg msg={msg} />
      </div>
    </section>
  );
}
