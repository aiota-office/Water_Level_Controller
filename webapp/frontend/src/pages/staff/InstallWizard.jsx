// New installation, step by step (technician flow; supporters use the same tool for any user).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { Msg, PageHead, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ServerUrl, Slider, TankPreview, appBrokerAddress, fwAtLeast, levelCm, mqttLink, tankSize } from "../../components/staff/ConfigPanel.jsx";
import { DeliveryPicker, useDelivery } from "../../components/staff/delivery.jsx";
import OnSiteTest from "../../components/staff/OnSiteTest.jsx";
import { measureSensor, sensorCommands, sensorProblem, writeSensorOverUsb } from "../../components/staff/SensorSettings.jsx";
import UsbBar, { Results, UsbLog } from "../../components/staff/UsbBar.jsx";
import { usbLink, useUsbLink } from "../../lib/usbLink.js";
import { tankIcon, tankName, tankWord } from "../../lib/tanks.js";
import TankPicker from "../../components/staff/TankPicker.jsx";
import WifiPicker from "../../components/staff/WifiPicker.jsx";
import { CreateOwner } from "./UsersPage.jsx";
import { ServerKey } from "./UserDetail.jsx";
import MotorConnection, { MOTOR_TYPES, motorPlan } from "../../components/staff/MotorConnection.jsx";

const STEPS = [
  ["User", "user"], ["Hardware", "wrench"], ["Sensor nodes", "tank"], ["Motor controller", "chip"],
  ["Write configuration", "usb"], ["On-site test", "play"], ["Save", "check"],
];

const CHECKS = [
  { icon: "tank", title: "Sensor height", text: "Ultrasonic sensor (HC-SR04) mounted at least 25 cm above the overflow level, dry under the lid", tip: "Closer than the closest reading (20 cm by default; the HC-SR04 can go down to about 3 cm) is the sensor's blind zone: it can't see the water there. The HC-SR04 is not waterproof, so keep it out of splashes and condensation.", art: "sensor" },
  { icon: "target", title: "Clear beam", text: "Beam clear of the inlet pipe and tank walls", tip: "An optional 75 mm stilling pipe stops ripples from giving jumpy readings.", art: "beam" },
  { icon: "bolt", title: "Motor on Relay 1", text: "Motor wired to Relay 1 with a fuse or MCB on the motor line", tip: "Bench test with a lamp in place of the motor first.", art: "relay" },
  { icon: "shield", title: "Starter above 1 HP", text: "Above 1 HP, the relay drives the starter / contactor coil", tip: "Never switch a big motor's current through the small relay directly.", art: "contactor" },
  { icon: "antenna", title: "Antennas on", text: "Antennas fitted on every LoRa module before power-on", tip: "Powering a LoRa module without its antenna can damage it.", art: "antenna" },
];

const newSensor = (type) => ({ device_id: "", tank_type: type, label: "", offset_cm: 25, height_cm: "", calibrate: "height" });

export default function InstallWizard() {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [owners, reloadOwners] = useLoad("/api/users?role=owner");
  const [ownerId, setOwnerId] = useState("");
  const [checks, setChecks] = useState(CHECKS.map(() => false));
  const [sensors, setSensors] = useState([newSensor("G"), newSensor("O")]);
  const [ctrl, setCtrl] = useState({ device_id: "", location: "", low: 30, high: 95, gmin: 20, relay2: "spare", maxrun: 90, minoff: 3, motor_type: "direct", pulse_ms: 1000 });
  const [userQ, setUserQ] = useState("");
  const [registered, setRegistered] = useState(null); // { keys: [{id,key}], ok: bool }
  const owner = owners?.find((o) => String(o.id) === String(ownerId));
  const network = owner ? 1000 + owner.id : 1;
  const validSensors = sensors.filter((s) => /^SN-[A-Z0-9]{2,12}$/i.test(s.device_id.trim()));

  const canNext = [
    !!owner,
    true,
    validSensors.length > 0,
    /^MC-[A-Z0-9]{2,12}$/i.test(ctrl.device_id.trim()) && Number(ctrl.high) - Number(ctrl.low) >= 10,
    !!registered?.ok,
    true,
    true,
  ][step];
  const why = ["Choose or create the user", "", "Add at least one sensor ID (SN-xxxxxx)", "Enter the controller ID (MC-xxxxxx), OFF level ≥ ON level + 10", "Link the devices to the user first", "", ""][step];

  return (
    <div className="stack">
      <PageHead title={user.role === "technician" ? "New installation" : "Setup tool"} sub="Create the user, link their sensors and motor controller, write the settings, test, save." />
      <div className="wizard-progress"><div style={{ width: `${(step / (STEPS.length - 1)) * 100}%` }} /></div>
      <ol className="stepper stepper-grid" style={{ "--n": STEPS.length }}>
        {STEPS.map(([s, icon], i) => (
          <li key={s} className={i === step ? "active" : i < step ? "done" : ""}>
            <button onClick={() => i < step && setStep(i)} disabled={i > step}><span>{i < step ? "✓" : <Icon name={icon} size={13} />}</span>{s}</button>
          </li>
        ))}
      </ol>

      <section className="card wizard-card">
        {step === 0 && (
          <div className="stack">
            <StepTitle n={1} icon="user" title="Create and register the user" sub="The owner logs in with this email and password." />
            <ExistingUserPicker owners={owners} q={userQ} setQ={setUserQ} ownerId={ownerId} setOwnerId={setOwnerId} />
            <div className="or-line"><span>or create a new one</span></div>
            <CreateOwner compact onDone={(o) => { reloadOwners(); setOwnerId(String(o.id)); }} />
          </div>
        )}

        {step === 1 && <HardwareStep checks={checks} setChecks={setChecks} />}

        {step === 2 && (
          <div className="stack">
            <StepTitle n={3} icon="tank" title="Add sensor nodes" sub="Plug each sensor in and read its ID, or type it from the label (SN-xxxxxx)." />
            <UsbBar />
            {sensors.map((s, i) => (
              <SensorEntry key={i} s={s} onChange={(v) => setSensors(sensors.map((x, k) => (k === i ? v : x)))}
                onRemove={sensors.length > 1 ? () => setSensors(sensors.filter((_, k) => k !== i)) : null} />
            ))}
            <div><button className="ghost" onClick={() => setSensors([...sensors, newSensor("O")])}><Icon name="plus" size={16} /> Another sensor</button></div>
          </div>
        )}

        {step === 3 && <ControllerStep ctrl={ctrl} setCtrl={setCtrl} sensors={validSensors}
          onSensor={(id, v) => setSensors(sensors.map((x) => (x.device_id === id ? { ...x, ...v } : x)))} />}

        {step === 4 && (
          <WriteStep owner={owner} ctrl={ctrl} sensors={validSensors} network={network}
            registered={registered} setRegistered={setRegistered} />
        )}

        {step === 5 && <TestStep controllerId={ctrl.device_id.trim().toUpperCase()} />}

        {step === 6 && <SaveStep owner={owner} ctrl={ctrl} sensors={validSensors} role={user.role} />}
      </section>

      <div className="row wizard-nav">
        <button className="ghost" onClick={() => setStep(step - 1)} disabled={step === 0}><Icon name="back" size={16} /> Back</button>
        <div className="grow" />
        {!canNext && why && <span className="muted small">{why}</span>}
        {step < STEPS.length - 1 && <button onClick={() => setStep(step + 1)} disabled={!canNext}>Next: {STEPS[step + 1][0]} <Icon name="next" size={16} /></button>}
      </div>
    </div>
  );
}

// Existing user: search by name or email, then pick one
function ExistingUserPicker({ owners, q, setQ, ownerId, setOwnerId }) {
  const s = q.trim().toLowerCase();
  const list = (owners || []).filter((o) => !s || `${o.name} ${o.email}`.toLowerCase().includes(s));
  const chosen = (owners || []).find((o) => String(o.id) === String(ownerId));
  return (
    <div className="stack-sm">
      <label>Existing user
        <input type="search" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {chosen && <div className="picked-user"><Icon name="check" size={16} /> <strong>{chosen.name || chosen.email}</strong> <span className="muted small">{chosen.email}</span>
        <button className="small-btn" onClick={() => setOwnerId("")}>Change</button></div>}
      {!chosen && (
        <div className="user-pick-list">
          {!owners && <div className="muted small">Loading…</div>}
          {owners && !list.length && <div className="muted small">{s ? "No user matches. Create a new one below." : "No users yet. Create one below."}</div>}
          {list.slice(0, 8).map((o) => (
            <button key={o.id} type="button" className="user-pick" onClick={() => setOwnerId(String(o.id))}>
              <strong>{o.name || "—"}</strong><span className="muted small">{o.email}</span>
            </button>
          ))}
          {list.length > 8 && <div className="muted small">{list.length - 8} more: type more of the name or email.</div>}
        </div>
      )}
    </div>
  );
}

function StepTitle({ n, icon, title, sub }) {
  return (
    <div className="step-title">
      <span className="step-icon"><Icon name={icon} size={22} /></span>
      <div><h2>{n}. {title}</h2>{sub && <p className="muted small">{sub}</p>}</div>
    </div>
  );
}

// ---------- 2. hardware ----------
function HardwareArt({ kind }) {
  // small line drawings, one per check
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };
  return (
    <svg viewBox="0 0 120 80" className="hw-art" aria-hidden="true">
      {kind === "sensor" && <g {...common}>
        <rect x="30" y="22" width="60" height="52" rx="4" /><path className="hw-water" d="M31 52h58v21H31z" />
        <rect x="48" y="6" width="24" height="10" rx="2" /><path d="M60 16v6" strokeDasharray="2 3" />
        <path d="M96 16v36" /><path d="M93 19l3-3 3 3M93 49l3 3 3-3" /><text x="101" y="37" fontSize="9" stroke="none" fill="currentColor">25cm+</text>
      </g>}
      {kind === "beam" && <g {...common}>
        <rect x="30" y="20" width="60" height="54" rx="4" /><path className="hw-water" d="M31 54h58v19H31z" />
        <rect x="50" y="6" width="20" height="9" rx="2" /><path className="hw-beam" d="M55 15l-6 39M65 15l6 39" />
        <path d="M84 8v30h-8" /><text x="88" y="12" fontSize="8" stroke="none" fill="currentColor">inlet</text>
      </g>}
      {kind === "relay" && <g {...common}>
        <rect x="10" y="26" width="34" height="28" rx="3" /><text x="15" y="44" fontSize="9" stroke="none" fill="currentColor">ESP32</text>
        <rect x="56" y="24" width="22" height="32" rx="3" /><path className="hw-pulse" d="M44 40h12" /><text x="60" y="43" fontSize="9" stroke="none" fill="currentColor">R1</text>
        <circle cx="100" cy="40" r="12" /><path d="M78 34h10M78 46h10" /><text x="94" y="44" fontSize="10" stroke="none" fill="currentColor">M</text>
        <path d="M100 52v12M95 64h10" />
      </g>}
      {kind === "contactor" && <g {...common}>
        <rect x="8" y="28" width="22" height="24" rx="3" /><text x="12" y="44" fontSize="9" stroke="none" fill="currentColor">R1</text>
        <path className="hw-pulse" d="M30 40h14" /><rect x="44" y="20" width="34" height="40" rx="4" /><text x="48" y="44" fontSize="8" stroke="none" fill="currentColor">starter</text>
        <path d="M78 40h10" /><circle cx="102" cy="40" r="13" /><text x="96" y="44" fontSize="10" stroke="none" fill="currentColor">M</text>
      </g>}
      {kind === "antenna" && <g {...common}>
        <rect x="38" y="44" width="44" height="26" rx="3" /><text x="45" y="61" fontSize="9" stroke="none" fill="currentColor">LoRa</text>
        <path d="M60 44V12" /><circle cx="60" cy="10" r="2" />
        <path className="hw-wave w1" d="M50 18a14 14 0 0 1 20 0" /><path className="hw-wave w2" d="M44 12a22 22 0 0 1 32 0" /><path className="hw-wave w3" d="M38 6a30 30 0 0 1 44 0" />
      </g>}
    </svg>
  );
}

function HardwareStep({ checks, setChecks }) {
  const done = checks.filter(Boolean).length;
  const pct = Math.round((done / checks.length) * 100);
  const R = 30, C = 2 * Math.PI * R;
  return (
    <div className="stack">
      <div className="hw-head">
        <StepTitle n={2} icon="wrench" title="Hardware installation on site" sub="Tick each item as you finish it. You can continue anyway." />
        <div className="hw-ring" aria-label={`${done} of ${checks.length} done`}>
          <svg viewBox="0 0 80 80" width="80" height="80">
            <circle cx="40" cy="40" r={R} fill="none" stroke="var(--line)" strokeWidth="8" />
            <circle cx="40" cy="40" r={R} fill="none" stroke="var(--role)" strokeWidth="8" strokeLinecap="round"
              strokeDasharray={`${(pct / 100) * C} ${C}`} transform="rotate(-90 40 40)" style={{ transition: "stroke-dasharray .5s" }} />
          </svg>
          <span><strong>{done}/{checks.length}</strong><small>done</small></span>
        </div>
      </div>
      <div className="hw-grid">
        {CHECKS.map((c, i) => (
          <button key={c.title} type="button" className={`hw-card ${checks[i] ? "checked" : ""}`} style={{ animationDelay: `${i * 70}ms` }}
            onClick={() => setChecks(checks.map((x, k) => (k === i ? !x : x)))} aria-pressed={checks[i]}>
            <HardwareArt kind={c.art} />
            <div className="hw-body">
              <div className="hw-title"><Icon name={c.icon} size={16} /> <strong>{c.title}</strong></div>
              <span>{c.text}</span>
              <small>{c.tip}</small>
            </div>
            <span className="hw-check">{checks[i] ? "✓" : ""}</span>
          </button>
        ))}
      </div>
      {done === checks.length && <div className="msg ok">All hardware checks done. Nice work.</div>}
    </div>
  );
}

// ---------- 3 / 4. device IDs ----------
function ReadIdButton({ kind, onId }) {
  const link = useUsbLink();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  return (
    <span className="read-id">
      <button type="button" className="small-btn" disabled={busy || !!link.busy} onClick={async () => {
        setBusy(true); setNote(null);
        try {
          const r = await link.readId(kind);
          onId(r.device_id);
          setNote(r.warning ? { ok: false, text: r.warning } : { ok: true, text: `Read ${r.device_id} ${r.source === "firmware" ? "from its firmware" : "from the chip"}` });
        } catch (e) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
      }}><Icon name="usb" size={14} /> {busy ? "Reading…" : "Read ID over USB"}</button>
      {note && <span className={note.ok ? "ok-text small" : "warn"}>{note.text}</span>}
    </span>
  );
}

function SensorEntry({ s, onChange, onRemove }) {
  const set = (k) => (e) => onChange({ ...s, [k]: e.target.value });
  return (
    <div className="sensor-card">
      <div className="sensor-card-head">
        <span className={`sensor-badge ${s.tank_type === "G" ? "ground" : "overhead"}`}><Icon name={tankIcon(s.tank_type)} size={20} /></span>
        <strong className="grow">{tankName(s.tank_type, s.label)} sensor</strong>
        {onRemove && <button className="small-btn" onClick={onRemove}>Remove</button>}
      </div>
      <div className="grid-form">
        <label>Device ID
          <input className="mono" value={s.device_id} onChange={(e) => onChange({ ...s, device_id: e.target.value.toUpperCase() })} placeholder="SN-E584F4" />
          <ReadIdButton kind="sensor" onId={(id) => onChange({ ...s, device_id: id })} />
        </label>
        <label className="span2">Tank<TankPicker type={s.tank_type} label={s.label} onChange={(v) => onChange({ ...s, ...v })} /></label>
        {s.tank_type === "X" && <div className="muted small span2">An "other" tank is shown to the owner with its name. It is only watched: the motor never uses it.</div>}
        <label>Sensor offset (cm)<input type="number" min="0" value={s.offset_cm} onChange={set("offset_cm")} /></label>
        <label>Calibrate by
          <select value={s.calibrate} onChange={set("calibrate")}>
            <option value="height">Entering the tank height</option>
            <option value="measure">Measuring the empty tank</option>
          </select>
        </label>
        {s.calibrate === "height" && <label>Tank height (cm)<input type="number" min="20" value={s.height_cm} onChange={set("height_cm")} /></label>}
      </div>
    </div>
  );
}

function ControllerStep({ ctrl, setCtrl, sensors, onSensor }) {
  // tank sizes from the sensors entered in step 2, so each level also shows in cm
  const ohTank = tankSize({ settings: sensors.find((x) => x.tank_type === "O") || {} });
  const grTank = tankSize({ settings: sensors.find((x) => x.tank_type === "G") || {} });
  const set = (k) => (e) => setCtrl({ ...ctrl, [k]: e.target.value });
  const setN = (k) => (v) => setCtrl({ ...ctrl, [k]: v });
  const gapOk = Number(ctrl.high) - Number(ctrl.low) >= 10;
  return (
    <div className="stack">
      <StepTitle n={4} icon="chip" title="Add the motor controller" sub="Plug the controller in and read its ID, or type it from the label (MC-xxxxxx)." />
      <UsbBar />
      <div className="grid-form" style={{ maxWidth: 420 }}>
        <label>Device ID
          <input className="mono" value={ctrl.device_id} onChange={(e) => setCtrl({ ...ctrl, device_id: e.target.value.toUpperCase() })} placeholder="MC-E5965C" />
          <ReadIdButton kind="motor" onId={(id) => setCtrl({ ...ctrl, device_id: id })} />
        </label>
      </div>
      <div className="chips">
        {sensors.map((s) => (
          <span key={s.device_id} className="chip-static chip-pick">
            <Icon name={tankIcon(s.tank_type)} size={14} /> {s.device_id || "(no ID yet)"}
            <TankPicker type={s.tank_type} label={s.label} onChange={(v) => onSensor(s.device_id, v)} />
          </span>
        ))}
        {!sensors.length && <span className="muted small">No sensors yet</span>}
      </div>
      <div className="levels-layout">
        <div className="stack-sm">
          <h3>Motor levels</h3>
          <Slider label="Motor ON when overhead tank is below" value={Number(ctrl.low)} min={5} max={85} color="var(--warn)" cm={levelCm(Number(ctrl.low), ohTank)} onChange={setN("low")} />
          <Slider label="Motor OFF when overhead tank reaches" value={Number(ctrl.high)} min={20} max={100} color="var(--danger)" cm={levelCm(Number(ctrl.high), ohTank)} onChange={setN("high")} />
          <Slider label="Never pump when ground tank is below" value={Number(ctrl.gmin)} min={5} max={80} color="var(--water)"
            cm={grTank ? levelCm(Number(ctrl.gmin), grTank) : !sensors.some((x) => x.tank_type === "G") ? "No ground sensor added, so this limit isn't used." : null} onChange={setN("gmin")} />
          {!ohTank && <div className="muted small">Enter the overhead tank's height in step 2 (Sensors) to see these levels in cm too.</div>}
          {!gapOk && <div className="warn">OFF level must be at least 10% above the ON level.</div>}
          <h3>Relays and safety</h3>
          <Slider label="Longest single run" value={Number(ctrl.maxrun)} min={5} max={240} step={5} unit=" min" onChange={setN("maxrun")} />
          <Slider label="Rest between starts" value={Number(ctrl.minoff)} min={1} max={60} unit=" min" onChange={setN("minoff")} />
          {ctrl.motor_type !== "starter"
            ? (
              <div className="num-set">
                <div className="num-row">
                  <span className="num-label">Relay 2</span>
                  <div className="seg">
                    {[["spare", "Spare"], ["motor2", "Second motor"], ["valve", "Valve"]].map(([v, l]) => (
                      <button type="button" key={v} className={ctrl.relay2 === v ? "active" : ""} onClick={() => setCtrl({ ...ctrl, relay2: v })}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>
            )
            : <div className="muted small">Relay 2 is the starter's STOP button.</div>}
        </div>
        <TankPreview low={Number(ctrl.low)} high={Number(ctrl.high)} tank={ohTank} />
      </div>
      <h3>How is the motor switched?</h3>
      <MotorConnection type={ctrl.motor_type} pulseMs={ctrl.pulse_ms}
        onChange={(m) => setCtrl({ ...ctrl, motor_type: m.type, pulse_ms: m.pulseMs, relay2: m.type === "starter" ? "stop" : ctrl.relay2 === "stop" ? "spare" : ctrl.relay2 })} />
    </div>
  );
}

// Register (or claim) a device; already registered to this same user counts as done.
async function registerOne(body) {
  try {
    return await api("/api/devices", { method: "POST", body });
  } catch (e) {
    if (e.status === 409) {
      const d = await api(`/api/devices/${body.device_id}`).catch(() => null);
      if (d && d.owner_id === body.owner_id) return d;
    }
    throw e;
  }
}

// ---------- 5. write ----------
function WriteStep({ owner, ctrl, sensors, network, registered, setRegistered }) {
  const cid = ctrl.device_id.trim().toUpperCase();
  const d = useDelivery(cid, "usb");
  const [wifi, setWifi] = useState({ ssid: "", pass: "" });
  const [server, setServer] = useState("");
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState(null);
  const [ctrlRes, setCtrlRes] = useState([]);
  const [busy, setBusy] = useState("");
  const [sensorState, setSensorState] = useState({}); // id -> { state, text, results }
  useEffect(() => { const k = registered?.keys?.find((x) => x.id === cid); if (k) setKey(k.key); }, [registered, cid]);
  // The web app address: this PC on the network, filled in so the controller can report (and show Online)
  const [serverInfo] = useLoad("/api/usb/server-info");
  useEffect(() => { if (!server && serverInfo?.urls?.[0]) setServer(serverInfo.urls[0]); }, [serverInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  const [motorNote, setMotorNote] = useState("");
  // MQTT link (firmware 0.3.0+), offered when this web app has a broker or AIOTA set up
  const appMqtt = serverInfo?.mqtt;
  const isAiota = appMqtt?.mode === "aiota";
  const [mqtt, setMqtt] = useState({ host: "", id: "", user: "", pass: "", base: "" });
  useEffect(() => { const b = appBrokerAddress(appMqtt); if (b && !mqtt.host) setMqtt((m) => ({ ...m, host: b })); }, [appMqtt?.host]); // eslint-disable-line react-hooks/exhaustive-deps
  const mq = mqttLink(mqtt, isAiota);
  const useMqtt = !!mq.host && (!isAiota || !!mq.id);
  const [mqttNote, setMqttNote] = useState("");
  useEffect(() => { setCtrlRes([]); }, [ctrl.low, ctrl.high, ctrl.gmin, ctrl.maxrun, ctrl.minoff]);

  async function register() {
    setMsg(null); setBusy("register");
    try {
      const keys = [];
      const c = await registerOne({ device_id: cid, owner_id: owner.id, location: ctrl.location, network_id: network });
      if (c.device_key) keys.push({ id: c.device_id, key: c.device_key });
      await api(`/api/devices/${cid}`, { method: "PATCH", body: { settings: { low: ctrl.low, high: ctrl.high, gmin: ctrl.gmin, maxrun: ctrl.maxrun, minoff: ctrl.minoff, relay2: ctrl.relay2, motor_type: ctrl.motor_type, pulse_ms: ctrl.pulse_ms } } });
      for (const s of sensors) {
        const id = s.device_id.trim().toUpperCase();
        await registerOne({ device_id: id, owner_id: owner.id, tank_type: s.tank_type, motor_ctrl_id: cid, location: ctrl.location, network_id: network });
        await api(`/api/devices/${id}`, { method: "PATCH", body: { tank_type: s.tank_type, settings: { height_cm: s.height_cm, offset_cm: s.offset_cm, calibrate: s.calibrate, label: s.tank_type === "X" ? (s.label || "").trim() : "" } } });
      }
      setRegistered({ ok: true, keys });
      setMsg({ ok: true, text: `Devices linked to ${owner.name || owner.email}.` });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  async function makeKey() {
    try {
      const k = await api(`/api/devices/${cid}/key`, { method: "POST" });
      setKey(k.device_key);
      setRegistered({ ...registered, keys: [{ id: cid, key: k.device_key }] });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  // The controller keeps OFF at least 10 % above ON at every moment, so the order matters: OFF first when it can go
  // there with the controller's present ON level, otherwise ON first. `cur` = the levels on the board now (USB), if known.
  const levelCmds = (cur) => {
    const hi = `SET HIGH ${ctrl.high}`, lo = `SET LOW ${ctrl.low}`;
    const highFirst = cur?.low == null || Number(ctrl.high) > Number(cur.low) + 10;
    return [...(highFirst ? [hi, lo] : [lo, hi]), `SET GMIN ${ctrl.gmin}`, `SET MAXRUN ${ctrl.maxrun}`, `SET MINOFF ${ctrl.minoff}`];
  };
  const controllerCmds = (fw, cur) => [
    `SET USER ${owner.id}`, `SET EMAIL ${owner.email}`, `SET NET ${network}`,
    ...sensors.map((s) => `SENSOR ADD ${s.device_id.trim().toUpperCase()} ${tankWord(s.tank_type)}`),
    ...levelCmds(cur),
    ...motorPlan(ctrl.motor_type, ctrl.pulse_ms, fw).cmds,
    ...(server ? [`SET SERVER ${server}`] : []),
    ...((server || useMqtt) && keyFor ? [`SET KEY ${keyFor}`] : []),
    // MQTT needs firmware 0.3.0+ (fw unknown = show it in the preview; the write checks the board first)
    ...(useMqtt && (fw == null || fwAtLeast(fw, "0.3.0")) ? mq.cmds : []),
    ...(wifi.ssid ? [`SET SSID ${wifi.ssid}`, `SET PASS ${wifi.pass}`] : []),
  ];

  async function writeController() {
    setBusy("ctrl"); setMsg(null); setCtrlRes([]); setMotorNote(""); setMqttNote("");
    try {
      let fw = null, cur = null;
      if (d.mode === "usb") {
        const board = await usbLink.status({ fresh: true });
        if (board.device !== "motor" || board.deviceId?.toUpperCase() !== cid) throw new Error(`The board on USB is ${board.deviceId || "unknown"}, not controller ${cid}. Plug in the controller.`);
        fw = board.fw;
        if (board.thresholds) cur = { low: board.thresholds.ohLow, high: board.thresholds.ohHigh };
      } else {
        fw = (await api(`/api/devices/${cid}`).catch(() => null))?.fw_version || null;
      }
      // No key yet (e.g. this controller was linked earlier): make one now, so it can report to this web app
      keyFor = key;
      if (useMqtt && fw && !fwAtLeast(fw, "0.3.0"))
        setMqttNote(`This controller has firmware ${fw}, which has no MQTT, so the MQTT link was not written. Flash 0.3.0 or newer, then write the link from the user's controller page (Wi-Fi & web link).`);
      if ((server || useMqtt) && !keyFor) {
        const k = await api(`/api/devices/${cid}/key`, { method: "POST" });
        keyFor = k.device_key;
        setKey(keyFor);
        setRegistered({ ...registered, keys: [{ id: cid, key: keyFor }] });
      }
      const plan = motorPlan(ctrl.motor_type, ctrl.pulse_ms, fw);
      setMotorNote(plan.problem);
      const r = await d.send(controllerCmds(fw, cur));
      setCtrlRes(r.results);
      const mqttWritten = useMqtt && (!fw || fwAtLeast(fw, "0.3.0"));
      // The web app's record always gets the levels that were just written (they may have changed after "Link devices")
      await api(`/api/devices/${cid}`, { method: "PATCH", body: { settings: {
        low: ctrl.low, high: ctrl.high, gmin: ctrl.gmin, maxrun: ctrl.maxrun, minoff: ctrl.minoff, relay2: ctrl.relay2, motor_type: ctrl.motor_type, pulse_ms: ctrl.pulse_ms,
        ...(wifi.ssid ? { ssid: wifi.ssid } : {}), ...(server ? { server } : {}), ...(mqttWritten ? mq.saved : {}) } } });
      setMsg(r.ok ? { ok: true, text: r.usb ? "Written to the controller over USB. It saved everything and is controlling the motor. Next: the on-site test shows if Wi-Fi and the web app link work." : "Queued. The controller picks it up when it's online." }
        : { ok: false, text: "The controller refused some settings: see the ✗ lines and what they mean." });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy("");
  }

  let keyFor = key;

  async function writeSensor(s) {
    const id = s.device_id.trim().toUpperCase();
    setSensorState((x) => ({ ...x, [id]: { state: "busy" } }));
    try {
      const r = await writeSensorOverUsb(id, sensorCommands(s, cid, network, owner.id));
      const m = r.ok ? await measureSensor().catch(() => null) : null;
      const now = m && (m.distanceCm > 0 ? ` · measures ${Math.round(m.levelPct)}% (${m.distanceCm} cm to water)` : "");
      setSensorState((x) => ({ ...x, [id]: { state: r.ok ? "ok" : "bad", text: r.ok ? `Written${now || ""}` : "Some settings refused", results: r.results, problem: sensorProblem(m) } }));
    } catch (e) { setSensorState((x) => ({ ...x, [id]: { state: "bad", text: e.message } })); }
  }

  return (
    <div className="stack">
      <StepTitle n={5} icon="usb" title="Write the configuration" sub={`Network ID ${network} is shared by this home's sensors and controller.`} />
      <div className="row wrap">
        <button onClick={register} disabled={registered?.ok || !!busy}>{registered?.ok ? "✓ Devices linked to user" : busy === "register" ? "Linking…" : `Link devices to ${owner?.name || owner?.email}`}</button>
      </div>
      {registered?.keys?.map((k) => <ServerKey key={k.id} id={k.id} keyText={k.key} />)}

      {registered?.ok && (
        <>
          <div className="write-block">
            <div className="write-block-head"><span className="step-icon sm"><Icon name="chip" size={18} /></span><h3 className="no-top">Motor controller {cid}</h3></div>
            <DeliveryPicker d={d} online={false} />
            <div className="grid-form">
              <WifiPicker label="Wi-Fi name" value={wifi.ssid} onChange={(ssid) => setWifi({ ...wifi, ssid })} focusId="wiz-wifi-pass" placeholder="Leave empty if no Wi-Fi at site" />
              <label>Wi-Fi password<input id="wiz-wifi-pass" type="password" value={wifi.pass} onChange={(e) => setWifi({ ...wifi, pass: e.target.value })} autoComplete="new-password" /></label>
              {appMqtt?.enabled && (
                <>
                  <label>MQTT broker<input value={mqtt.host} onChange={(e) => setMqtt({ ...mqtt, host: e.target.value })} placeholder="broker.example.com:1883" /></label>
                  <label>{isAiota ? "AIOTA device ID (dev_…)" : "Client ID (if the broker gives one)"}<input value={mqtt.id} onChange={(e) => setMqtt({ ...mqtt, id: e.target.value })} placeholder={isAiota ? "dev_xxxxxxxxxxxx" : cid} autoComplete="off" /></label>
                  {!isAiota && <label>Broker user name (if it has one)<input value={mqtt.user} onChange={(e) => setMqtt({ ...mqtt, user: e.target.value })} autoComplete="off" /></label>}
                  <label>{isAiota ? "AIOTA device password" : "Broker password"}<input type="password" value={mqtt.pass} onChange={(e) => setMqtt({ ...mqtt, pass: e.target.value })} autoComplete="new-password" /></label>
                  {!isAiota && <label>Topic base (if the broker gives one)<input value={mqtt.base} onChange={(e) => setMqtt({ ...mqtt, base: e.target.value })} placeholder={`wlc/${cid}`} autoComplete="off" /></label>}
                </>
              )}
              <ServerUrl value={server} onChange={setServer} />
              <label>Server key
                <input className="mono" value={key ? `${key.slice(0, 6)}••••••••` : ""} readOnly placeholder="Shown once when linked" />
                {!key && <button type="button" className="small-btn" onClick={makeKey}>Make a new key</button>}
              </label>
            </div>
            <div className="levels-to-write">
              <strong>Motor levels to write:</strong> ON below <b>{ctrl.low}%</b> · OFF at <b>{ctrl.high}%</b> · never pump when the ground tank is below <b>{ctrl.gmin}%</b>{" "}
              · longest run <b>{ctrl.maxrun} min</b> · rest <b>{ctrl.minoff} min</b>
              <span className="muted small"> (change them in step 4, “Motor controller”)</span>
            </div>
            <details open>
              <summary className="small">Commands that will be written ({controllerCmds(null).length})</summary>
              <pre className="usb-log">{controllerCmds(null).map((c) => (/^SET (PASS|KEY|MQTTPASS) /.test(c) ? `${c.split(" ").slice(0, 2).join(" ")} ********` : c)).join("\n")}</pre>
            </details>
            {appMqtt?.enabled && (
              <p className="muted small">
                {isAiota ? "On AIOTA, add a device for this controller and enter its device ID and password: the controller then reports through AIOTA and shows Online here. "
                  : "The controller reports through the MQTT broker; commands reach it at once. "}
                Needs controller firmware 0.3.0 or newer. The web app address below is the fallback when MQTT is off.
                {mq.host && isAiota && !mq.id && <strong> Enter the AIOTA device ID, or the MQTT link is left out.</strong>}
              </p>
            )}
            <div className="row wrap">
              <button onClick={writeController} disabled={!!busy}>{busy === "ctrl" ? <><span className="spinner sm light" /> Writing…</> : "Write to controller"}</button>
              {!server && !useMqtt && <span className="warn small">Without an MQTT link or the web app address the controller works, but it can never report here and shows Offline.</span>}
            </div>
            <Results results={ctrlRes} />
            {motorNote && <div className="msg error">{motorNote}</div>}
            {mqttNote && <div className="msg error">{mqttNote}</div>}
          </div>

          <div className="write-block">
            <div className="write-block-head"><span className="step-icon sm"><Icon name="tank" size={18} /></span><h3 className="no-top">Sensor nodes (USB only)</h3></div>
            <p className="muted small">Unplug the controller, plug in one sensor, press its button. Then the next. The app checks the right sensor is plugged in.</p>
            {d.mode !== "usb" && <UsbBar compact />}
            <div className="sensor-write-list">
              {sensors.map((s) => {
                const id = s.device_id.trim().toUpperCase();
                const st = sensorState[id] || {};
                return (
                  <div key={id} className={`sensor-write ${st.state || ""}`}>
                    <Icon name={tankIcon(s.tank_type)} size={18} />
                    <strong className="mono">{id}</strong>
                    <span className="muted small grow">{s.tank_type === "G" ? "Ground" : s.tank_type === "X" ? tankName("X", s.label) : "Overhead"}{st.text ? ` · ${st.text}` : ""}</span>
                    <button className={st.state === "ok" ? "ghost" : ""} disabled={st.state === "busy"} onClick={() => writeSensor(s)}>
                      {st.state === "busy" ? "Writing…" : st.state === "ok" ? "✓ Write again" : "Write to sensor"}
                    </button>
                    {st.results && <div className="full"><Results results={st.results} /></div>}
                    {st.problem && <div className="full hint warn-hint">{st.problem}</div>}
                  </div>
                );
              })}
            </div>
          </div>
          <UsbLog />
        </>
      )}
      <Msg msg={msg} />
    </div>
  );
}

// ---------- 6. test ----------
function TestStep({ controllerId }) {
  const [dev, reload] = useLoad(`/api/devices/${controllerId}`, 5000);
  const d = useDelivery(controllerId, "usb");
  return (
    <div className="stack">
      <StepTitle n={6} icon="play" title="On-site test" sub="Plug in the controller by USB, read its live status, then click each relay and do a short motor run." />
      <OnSiteTest controllerId={controllerId} d={d} dev={dev} onPushed={reload} />
    </div>
  );
}

// ---------- 7. save ----------
function SaveStep({ owner, ctrl, sensors, role }) {
  const [msg, setMsg] = useState(null);
  const [done, setDone] = useState(false);
  const cid = ctrl.device_id.trim().toUpperCase();
  async function save() {
    try {
      await api(`/api/devices/${cid}`, { method: "PATCH", body: { mark_installed: true } });
      for (const s of sensors) await api(`/api/devices/${s.device_id.trim().toUpperCase()}`, { method: "PATCH", body: { mark_installed: true } });
      setDone(true);
      setMsg({ ok: true, text: "Installation saved." });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  return (
    <div className="stack">
      <StepTitle n={7} icon="check" title="Save" sub="Check the summary and save the installation." />
      <ul className="summary">
        <li><span>User</span><strong>{owner?.name || owner?.email}</strong></li>
        <li><span>Motor controller</span><strong className="mono">{cid}</strong></li>
        {sensors.map((s) => <li key={s.device_id}><span>{s.tank_type === "G" ? "Ground sensor" : s.tank_type === "X" ? `${tankName("X", s.label)} sensor` : "Overhead sensor"}</span><strong className="mono">{s.device_id}</strong></li>)}
        <li><span>Levels</span><strong>ON below {ctrl.low}% · OFF at {ctrl.high}% · ground min {ctrl.gmin}%</strong></li>
        <li><span>Safety</span><strong>max run {ctrl.maxrun} min · min OFF {ctrl.minoff} min</strong></li>
      </ul>
      {!done ? <div><button onClick={save}>Save installation</button></div> : (
        <div className="stack-sm done-box">
          <div className="big-check">✓</div>
          <p>The devices are now on this user and on your dashboard. {owner?.email} can log in with the User / Owner login.</p>
          <div className="row wrap">
            <Link className="btn" to={`/${role}/users/${owner?.id}`}>Open this user</Link>
            <Link className="btn ghost" to={`/${role}`}>Dashboard</Link>
          </div>
        </div>
      )}
      <Msg msg={msg} />
    </div>
  );
}
