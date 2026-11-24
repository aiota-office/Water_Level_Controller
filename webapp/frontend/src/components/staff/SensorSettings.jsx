// Tank details for one sensor node: tank type, height, sensor offset, calibration.
// Saved on the server, and written to the sensor itself over USB (sensor nodes have no Wi-Fi).
import { useState } from "react";
import { api } from "../../api.js";
import { usbLink, useUsbLink } from "../../lib/usbLink.js";
import { Msg, Online, flagText, fmtTime } from "../common.jsx";
import Icon from "../Icon.jsx";
import UsbBar, { Results } from "./UsbBar.jsx";
import TankPicker from "./TankPicker.jsx";
import { tankIcon, tankName, tankWord } from "../../lib/tanks.js";

export function sensorCommands(s, controllerId, network, userId) {
  const cmds = [`SET TYPE ${tankWord(s.tank_type)}`];
  if (userId) cmds.push(`SET USER ${userId}`);
  if (controllerId) cmds.push(`SET MOTOR ${controllerId}`);
  if (network) cmds.push(`SET NET ${network}`);
  if (s.offset_cm !== "" && s.offset_cm != null) cmds.push(`SET OFFSET ${s.offset_cm}`);   // 0 is valid: the sensor sits at the full line
  if (s.min_cm !== "" && s.min_cm != null && (Number(s.min_cm) !== 20 || s.min_touched)) cmds.push(`SET MINCM ${s.min_cm}`);   // needs sensor firmware 0.3.2+
  if (s.scale != null && s.scale !== "" && Number(s.scale) !== 1) cmds.push(`SET SCALE ${Number(s.scale).toFixed(4)}`);        // the water calibration, firmware 0.3.3+
  if (s.trim != null && s.trim !== "" && Number(s.trim) !== 0) cmds.push(`SET TRIM ${Number(s.trim).toFixed(2)}`);
  if (s.calibrate === "measure") cmds.push("CALIBRATE");
  else if (s.height_cm) cmds.push(`SET HEIGHT ${s.height_cm}`);
  return cmds;
}

// Check the right sensor is plugged in, then write. Returns { ok, results, board }.
export async function writeSensorOverUsb(deviceId, cmds, { fresh = true } = {}) {
  const board = await usbLink.status({ fresh });
  if (board.device !== "sensor") throw new Error(`The board on USB is ${board.deviceId || "not a sensor"} (${board.device === "motor" ? "a motor controller" : "unknown"}). Plug in sensor ${deviceId}.`);
  if (board.deviceId?.toUpperCase() !== deviceId.toUpperCase()) throw new Error(`The sensor on USB is ${board.deviceId}, not ${deviceId}. Plug in ${deviceId}, or correct the device ID.`);
  const r = await usbLink.send(cmds);
  return { ...r, board };
}

// Measure now (READ) instead of showing the last 30 s cycle; one bad ping round is retried twice.
// READ only measures: it changes no setting. Returns the sensor's JSON after the measurement.
export async function measureSensor() {
  let j = null;
  for (let i = 0; i < 3; i++) {
    await usbLink.send(["READ"]).catch(() => null);
    j = await usbLink.status();
    if (j.device !== "sensor" || j.distanceCm > 0) break;
  }
  return { ...j, measuredAt: Date.now() };
}

// What a flag means and what to check
export function sensorProblem(b) {
  if (!b) return null;
  const us = b.us; // firmware 0.1.1+: what the 5 pings of the last measurement got
  if ((b.flags & 1 || b.distanceCm < 0) && us?.pings) {
    // Waterproof modules (SR04M-2, AJ-SR04M) answer "nothing found" with a long pulse (counted as too far) or skip
    // a ping: some "too far" among the misses means the module works but sees no surface in its range
    if (us.tooFar > 0 && us.noEcho + us.tooFar >= us.pings - 1) return `The sensor works, but it found no surface in its range on ${us.noEcho + us.tooFar} of ${us.pings} pings. Point the sensor straight down at the water or a flat board between ${b.minCm ?? 20} cm and about 4 m away. It cannot see anything closer than its blind zone (about 3 cm for the HC-SR04, 20-25 cm for the waterproof SR04M-2), so a small test tank with the sensor just above the water can read as nothing.`;
    if (us.tooClose >= us.noEcho && us.tooClose >= us.tooFar) return `Something is closer than the sensor is set to read (${us.tooClose} of ${us.pings} pings saw it at about ${Math.round(us.closeCm)} cm; the closest it accepts is ${b.minCm ?? 20} cm). Move the object or your hand away, mount the sensor higher above the full level, or for a short test tank lower “Closest reading” below.`;
    if (us.noEcho >= us.tooFar) return `No echo on ${us.noEcho} of ${us.pings} pings. Either nothing flat is in front of it (point it straight down at the water or a flat board, more than ${b.minCm ?? 20} cm away), or the sensor isn't working: check TRIG (RX) to GPIO 33, ECHO (TX) through the divider to GPIO 32, 5 V and GND, and on a waterproof SR04M-2 that the probe's 2-pin plug is pushed fully into the module. In a serial monitor (115200 baud) type PROBE for a full check, or LIVE and move a flat board in front of the sensor.`;
    return `Nothing within 6 m on ${us.tooFar} of ${us.pings} pings: it's pointing at open air. Point it at the water or a flat surface.`;
  }
  if (b.flags & 1 || b.distanceCm < 0) return "The ultrasonic sensor got no echo back (tried 3 times). Check the sensor wiring (Trig / RX to GPIO 33, Echo / TX through the divider to GPIO 32, 5 V and GND), that it points straight down at the water or a flat surface, and that the surface is farther than the closest reading from the sensor face (closer is its blind zone).";
  if (b.flags & 4) return "No tank height yet: enter the tank height and press “Save and write to sensor” (or calibrate on an empty tank).";
  if (b.flags & 2) return "The water is above the full level (overflow): check the height and offset, or the tank is overfilling.";
  return null;
}

// The calibration line through the points: true distance = measured x a + b. One point fixes the shift (b), two points
// also fix the scale (a). The numbers are folded into what the sensor already applies (its scale and trim).
export function solveCalibration(pts) {
  const base = pts[0];
  let a = 1;
  if (pts.length === 2 && Math.abs(pts[1].d - pts[0].d) >= 4 && Math.abs(pts[1].t - pts[0].t) >= 4) a = (pts[1].t - pts[0].t) / (pts[1].d - pts[0].d);
  const b = pts.reduce((sum, p) => sum + (p.t - a * p.d), 0) / pts.length;
  return { a, b, scale: a * base.scale, trim: a * base.trim + b };
}

// Calibrate with real water: pour a depth you measured with a ruler, take a reading; do it at a second depth for the best result.
function WaterCalibration({ dev, onSaved }) {
  const [pts, setPts] = useState([]);              // { depth, d (what the sensor says), t (what it should say), scale, trim }
  const [depth, setDepth] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);
  const [open, setOpen] = useState(false);
  const calib = dev.settings?.scale != null && (Number(dev.settings.scale) !== 1 || Number(dev.settings.trim || 0) !== 0);

  async function take() {
    setBusy("take"); setMsg(null);
    try {
      const dep = Number(depth);
      if (!(dep >= 0)) throw new Error("Enter the water depth you measured, in cm.");
      const b = await usbLink.status({ fresh: true });
      if (b.device !== "sensor" || b.deviceId?.toUpperCase() !== dev.device_id.toUpperCase()) throw new Error(`Plug in ${dev.device_id} (the board on USB is ${b.deviceId || "not a sensor"}).`);
      if (b.scale == null) throw new Error("This sensor has older firmware. Flash sensor firmware 0.3.3 (Developer page) first.");
      if (!(b.tankHeightCm > 0)) throw new Error("Enter the tank height and press “Save and write to sensor” first.");
      if (dep > b.tankHeightCm) throw new Error(`The water can't be deeper than the tank height (${b.tankHeightCm} cm).`);
      const ds = []; let last = b;
      for (let i = 0; i < 4; i++) { const j = await measureSensor(); last = j; if (j.distanceCm > 0) ds.push(j.distanceCm); }
      if (ds.length < 3) throw new Error("The sensor couldn't get a steady echo. Point it straight down at the water and try again.");
      const spread = Math.max(...ds) - Math.min(...ds);
      if (spread > 1.5) throw new Error(`The readings jump around (${spread.toFixed(1)} cm apart). Keep the water still and the sensor steady, then try again.`);
      const d = ds.reduce((x, y) => x + y, 0) / ds.length;
      const t = last.offsetCm + (last.tankHeightCm - dep);          // the distance it should have measured
      setPts((cur) => [...cur.slice(-1), { depth: dep, d, t, scale: last.scale, trim: last.trim, offset: last.offsetCm, height: last.tankHeightCm }].slice(-2));
      setDepth("");
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  async function apply() {
    setBusy("apply"); setMsg(null);
    try {
      const { a, b, scale, trim } = solveCalibration(pts);
      if (a < 0.7 || a > 1.3) throw new Error("The two points don't line up (the scale would be off by more than 30 %). Take them again with the water still.");
      if (Math.abs(trim) > 30 || scale < 0.5 || scale > 2) throw new Error("The correction is too big. Check the tank height and offset, and that the sensor points at the water.");
      const r = await writeSensorOverUsb(dev.device_id, [`SET SCALE ${scale.toFixed(4)}`, `SET TRIM ${trim.toFixed(2)}`], { fresh: false });
      if (!r.ok) throw new Error("The sensor refused the calibration: " + (r.results.find((x) => !x.ok)?.reply || "see the USB log") + ". It needs firmware 0.3.3.");
      await api(`/api/devices/${dev.device_id}`, { method: "PATCH", body: { settings: { scale: Number(scale.toFixed(4)), trim: Number(trim.toFixed(2)) } } });
      onSaved?.();
      const j = await measureSensor();
      const water = j.distanceCm > 0 ? j.tankHeightCm - (j.distanceCm - j.offsetCm) : null;
      const last = pts[pts.length - 1];
      setMsg({ ok: true, text: `Calibrated (scale ${scale.toFixed(3)}, shift ${trim >= 0 ? "+" : ""}${trim.toFixed(2)} cm).${water != null ? ` At the last depth you entered (${last.depth} cm) it now reads ${water.toFixed(1)} cm, ${(water / j.tankHeightCm * 100).toFixed(1)} %.` : ""}` });
      setPts([]);
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  async function reset() {
    setBusy("reset"); setMsg(null);
    try {
      const r = await writeSensorOverUsb(dev.device_id, ["SET SCALE 1", "SET TRIM 0"]);
      if (!r.ok) throw new Error("The sensor refused: it needs firmware 0.3.3.");
      await api(`/api/devices/${dev.device_id}`, { method: "PATCH", body: { settings: { scale: 1, trim: 0 } } });
      onSaved?.(); setPts([]); setMsg({ ok: true, text: "Calibration removed." });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  const preview = pts.length ? solveCalibration(pts) : null;
  return (
    <div className="water-cal">
      <button type="button" className="small-btn" onClick={() => setOpen(!open)}>{open ? "Hide water calibration" : `Calibrate with water${calib ? " (on)" : ""}`}</button>
      {open && (
        <div className="stack-sm">
          <p className="muted small hint"><Icon name="info" size={14} /> For the most accurate level: pour water to a depth you measure with a ruler (from the tank bottom), type it here and press <strong>Take reading</strong>. Do it again at a second depth, at least 5 cm different, then press <strong>Apply</strong>. The sensor needs to be plugged in by USB, and the water still. One point fixes a constant error; two points also fix a scale error.</p>
          <div className="row wrap" style={{ alignItems: "end" }}>
            <label>Real water depth (cm)<input type="number" min="0" step="0.1" value={depth} onChange={(e) => setDepth(e.target.value)} placeholder="e.g. 11" /></label>
            <button type="button" onClick={take} disabled={!!busy || depth === ""}>{busy === "take" ? "Reading…" : `Take reading (point ${Math.min(pts.length + 1, 2)})`}</button>
          </div>
          {pts.length > 0 && (
            <table className="cal-table">
              <thead><tr><th>Point</th><th>Real depth</th><th>Sensor says</th><th>Should say</th><th>Error</th></tr></thead>
              <tbody>
                {pts.map((p, i) => (
                  <tr key={i}><td>{i + 1}</td><td>{p.depth} cm</td><td>{p.d.toFixed(1)} cm</td><td>{p.t.toFixed(1)} cm</td><td className={Math.abs(p.d - p.t) > 0.7 ? "warn" : "ok-text"}>{(p.d - p.t >= 0 ? "+" : "") + (p.d - p.t).toFixed(1)} cm</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {preview && <div className="muted small">{pts.length === 1 ? "One point: only the shift is corrected" : "Two points: shift and scale"}. New correction: scale {preview.scale.toFixed(3)}, shift {preview.trim >= 0 ? "+" : ""}{preview.trim.toFixed(2)} cm.</div>}
          <div className="row wrap">
            <button type="button" onClick={apply} disabled={!!busy || !pts.length}>{busy === "apply" ? "Writing…" : "Apply calibration"}</button>
            {pts.length > 0 && <button type="button" className="ghost" onClick={() => setPts([])} disabled={!!busy}>Clear points</button>}
            {calib && <button type="button" className="ghost" onClick={reset} disabled={!!busy}>Remove calibration</button>}
          </div>
          <Msg msg={msg} />
        </div>
      )}
    </div>
  );
}

export default function SensorSettings({ dev, onSaved }) {
  const st = dev.settings || {};
  const link = useUsbLink();
  const [s, setS] = useState({
    tank_type: dev.tank_type || "O", label: st.label || "", height_cm: st.height_cm ?? "", offset_cm: st.offset_cm ?? 25, min_cm: st.min_cm ?? 20, min_touched: st.min_cm != null, calibrate: st.calibrate || "height",
  });
  const [msg, setMsg] = useState(null);
  const [results, setResults] = useState([]);
  const [board, setBoard] = useState(null);
  const [showUsb, setShowUsb] = useState(false);
  const [busy, setBusy] = useState("");
  const set = (k) => (e) => setS({ ...s, [k]: e.target.value });

  async function save(quiet) {
    await api(`/api/devices/${dev.device_id}`, {
      method: "PATCH",
      body: { tank_type: s.tank_type, settings: { height_cm: s.height_cm, offset_cm: s.offset_cm, min_cm: s.min_cm, calibrate: s.calibrate, label: s.tank_type === "X" ? (s.label || "").trim() : "" } },
    });
    if (!quiet) setMsg({ ok: true, text: "Tank details saved on the server." });
    onSaved?.();
  }

  async function push(j) {
    await api(`/api/devices/${dev.device_id}/usb-status`, { method: "POST", body: j }).then(() => onSaved?.()).catch(() => {});
  }

  async function writeUsb() {
    setBusy("write"); setMsg(null); setResults([]); setShowUsb(true);
    try {
      await save(true);
      const r = await writeSensorOverUsb(dev.device_id, sensorCommands({ ...s, scale: st.scale, trim: st.trim }, dev.motor_ctrl_id, dev.network_id, dev.owner_id));
      setResults(r.results);
      const after = await measureSensor().catch(() => r.board);
      setBoard(after); push(after);
      setMsg(r.ok ? { ok: true, text: `Saved and written to ${dev.device_id}. The sensor now reports to ${dev.motor_ctrl_id || "its controller"}.` }
        : { ok: false, text: "The sensor refused some settings: see the ✗ lines." });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  async function readUsb() {
    setBusy("read"); setMsg(null); setShowUsb(true);
    try {
      await usbLink.status({ fresh: true });
      const j = await measureSensor();
      setBoard(j);
      if (j.deviceId?.toUpperCase() !== dev.device_id) setMsg({ ok: false, text: `The board on USB is ${j.deviceId}, not ${dev.device_id}.` });
      else push(j);
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  const lvl = board?.deviceId?.toUpperCase() === dev.device_id ? board.levelPct : dev.status?.level;
  return (
    <div className="sensor-card">
      <div className="sensor-card-head">
        <span className={`sensor-badge ${s.tank_type === "G" ? "ground" : "overhead"}`}><Icon name={tankIcon(s.tank_type)} size={20} /></span>
        <div className="grow">
          <div className="row wrap"><strong className="mono">{dev.device_id}</strong><Online on={dev.online} /></div>
          <div className="muted small">{tankName(s.tank_type, s.label)} · reports to {dev.motor_ctrl_id || "—"} · last heard {fmtTime(dev.last_seen)}</div>
        </div>
        {lvl != null && lvl >= 0 && <div className="sensor-level"><strong>{Math.round(lvl)}%</strong><small>level</small></div>}
      </div>

      <label>Tank<TankPicker type={s.tank_type} label={s.label} onChange={(v) => setS({ ...s, ...v })} /></label>
      {s.tank_type === "X" && <div className="muted small">An "other" tank is shown to the owner with its name. It is only watched: the motor never uses it. Needs sensor firmware 0.2.1+ and controller firmware 0.3.7+.</div>}
      <div className="grid-form">
        <label>Sensor offset (cm)<input type="number" min="0" max="200" value={s.offset_cm} onChange={set("offset_cm")} /></label>
        <label>Closest reading (cm)<input type="number" min="3" max="50" value={s.min_cm} onChange={(e) => setS({ ...s, min_cm: e.target.value, min_touched: true })} /></label>
        <label>Calibrate by
          <select value={s.calibrate} onChange={set("calibrate")}>
            <option value="height">Entering the tank height</option>
            <option value="measure">Measuring the empty tank now</option>
          </select>
        </label>
        {s.calibrate === "height" && <label>Tank height (cm)<input type="number" min="20" max="1000" value={s.height_cm} onChange={set("height_cm")} /></label>}
      </div>
      <p className="muted small hint"><Icon name="info" size={14} /> Height = tank bottom to full level. Offset = sensor face to full level (0 if the sensor sits at the full line). Closest reading = the shortest distance it trusts (its blind zone): 20 is safe for both sensors; the HC-SR04 can go lower (down to about 3) for a short test tank, the waterproof SR04M-2 cannot. Water level = (height − (distance − offset)) ÷ height. “Measuring” needs the tank empty.</p>

      <div className="row wrap">
        <button className="ghost" onClick={() => save().catch((e) => setMsg({ ok: false, text: e.message }))} disabled={!!busy}><Icon name="save" size={16} /> Save</button>
        <button onClick={writeUsb} disabled={!!busy}>{busy === "write" ? <><span className="spinner sm light" /> Writing…</> : <><Icon name="usb" size={16} /> Save and write to sensor</>}</button>
        <button className="ghost" onClick={readUsb} disabled={!!busy}>{busy === "read" ? "Reading…" : "Read from sensor"}</button>
        <button className="small-btn" onClick={() => setShowUsb(!showUsb)}>{showUsb ? "Hide USB settings" : "USB settings"}</button>
      </div>
      {showUsb && <UsbBar compact />}
      <Msg msg={msg} />
      <Results results={results} />
      <WaterCalibration dev={dev} onSaved={onSaved} />
      {board?.device === "sensor" && (
        <div className="board-readout">
          <div><small>On the sensor</small><strong className="mono">{board.deviceId}</strong></div>
          <div><small>Tank</small><strong>{board.sensorType}</strong></div>
          <div><small>Height / offset</small><strong>{board.tankHeightCm} / {board.offsetCm} cm</strong></div>
          {board.minCm != null && <div><small>Closest reading</small><strong>{board.minCm} cm</strong></div>}
          {board.scale != null && (board.scale !== 1 || board.trim !== 0) && <div><small>Calibration</small><strong>× {board.scale} {board.trim >= 0 ? "+" : ""}{board.trim} cm</strong></div>}
          {board.distanceCm >= 0 && board.levelPct >= 0 && board.tankHeightCm > 0 && <div><small>Water depth</small><strong>≈ {(board.levelPct / 100 * board.tankHeightCm).toFixed(1)} cm</strong></div>}
          <div><small>Distance</small><strong>{board.distanceCm >= 0 ? `${board.distanceCm} cm` : "—"}</strong></div>
          <div><small>Level</small><strong>{board.levelPct >= 0 ? `${board.levelPct}%` : "—"}</strong></div>
          <div><small>Controller</small><strong className="mono">{board.motorCtrlId || "—"}</strong></div>
          <div><small>Network</small><strong>{board.networkId}</strong></div>
          <div><small>Status</small><strong className={board.configured ? "ok-text" : "warn"}>{board.configured ? "Configured" : "Not configured"}</strong></div>
          {board.flags > 0 && <div><small>Flags</small><strong className="warn">{flagText(board.flags)}</strong></div>}
          <div className="readout-foot muted small">
            {board.measuredAt ? `Measured just now (${new Date(board.measuredAt).toLocaleTimeString()})` : "Last reading on the sensor"}
            {board.lastAckRssi ? ` · controller answered at ${board.lastAckRssi} dBm` : " · no answer from the controller over LoRa yet"}
          </div>
          {sensorProblem(board) && <div className="hint warn-hint readout-foot">{sensorProblem(board)}</div>}
        </div>
      )}
      {link.busy && !busy && <div className="muted small">USB is busy with another board action…</div>}
    </div>
  );
}
