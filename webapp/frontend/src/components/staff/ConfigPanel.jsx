// Configure one motor controller, in tabs: levels + safety, Wi-Fi + web link, relays, on-site test, history.
import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { Msg, Online, fmtTime, useLoad } from "../common.jsx";
import Icon from "../Icon.jsx";
import { DeliveryPicker, useDelivery } from "./delivery.jsx";
import OnSiteTest from "./OnSiteTest.jsx";
import { Results, UsbLog } from "./UsbBar.jsx";
import MotorConnection, { MOTOR_TYPES, motorPlan } from "./MotorConnection.jsx";
import { LiveLink, LiveRelays, bestServerUrl, useLiveBoard } from "./LiveBoard.jsx";
import ConfirmButton from "../ConfirmButton.jsx";
import WifiPicker from "./WifiPicker.jsx";

export function thresholdCommands(t, current = {}) {
  // HIGH first when raising, LOW first when lowering, so the firmware's 10 % gap rule never blocks it
  const map = [["HIGH", "high"], ["LOW", "low"], ["GMIN", "gmin"], ["MAXRUN", "maxrun"], ["MINOFF", "minoff"], ["NORISE", "norise"]];
  const raising = Number(t.high) > Number(current.high ?? 0);
  const order = raising ? map : [map[1], map[0], ...map.slice(2)];
  const cmds = [];
  for (const [cmd, k] of order) {
    if (k === "norise" && current.norise == null) continue;   // firmware before 0.3.6 has no dry-run stop
    if (t[k] !== "" && t[k] != null && String(t[k]) !== String(current[k] ?? "")) cmds.push(`SET ${cmd} ${t[k]}`);
  }
  return cmds;
}

// A setting you change with a number box and − / + buttons (type a value, or tap − and +; it stays inside min and max),
// with the label, the same point in cm (for tank levels) and a help line. Kept under the old name "Slider" for its callers.
export function Slider({ label, help, value, onChange, min, max, unit = "%", color, cm, step = 1 }) {
  const n = Number(value) || 0;
  const clamp = (v) => Math.min(max, Math.max(min, v));
  const nudge = (d) => onChange(clamp(Math.round((n + d) / step) * step));
  const shown = unit.trim().startsWith("(") ? "" : unit;                      // " (off)" style units are not shown beside the box
  return (
    <div className="num-set">
      <div className="num-row">
        <span className="num-label">{label}</span>
        <span className="num-box" style={color ? { "--c": color } : undefined}>
          <button type="button" aria-label={`Less: ${label}`} onClick={() => nudge(-step)} disabled={n <= min}>−</button>
          <input type="number" inputMode="numeric" min={min} max={max} step={step} value={value ?? ""} aria-label={label}
            onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
            onBlur={(e) => onChange(clamp(Number(e.target.value) || min))} />
          <span className="num-unit">{shown.trim() || (unit.trim().startsWith("(") ? unit.trim() : "")}</span>
          <button type="button" aria-label={`More: ${label}`} onClick={() => nudge(step)} disabled={n >= max}>+</button>
        </span>
      </div>
      {cm && <span className="slider-cm">{cm}</span>}
      {help && <small>{help}</small>}
    </div>
  );
}

// The MQTT link as controller commands (firmware 0.3.0+). On AIOTA the device ID is also the user name
// and the middle of the topics, so one field fills all three. The broker address goes last: on Wi-Fi
// delivery it is the command that switches the link over.
export function mqttLink(form, isAiota) {
  const host = (form.host || "").trim(), id = (form.id || "").trim();
  const user = (form.user || "").trim() || (isAiota ? id : "");
  const base = (form.base || "").trim().replace(/\/+$/, "") || (isAiota && id ? `devices/${id}` : "");
  const cmds = [...(user ? [`SET MQTTUSER ${user}`, ...(form.pass ? [`SET MQTTPASS ${form.pass}`] : [])] : ["SET MQTTUSER -", "SET MQTTPASS -"]),
    `SET MQTTID ${id || "-"}`, `SET MQTTBASE ${base || "-"}`, `SET MQTT ${host}`];
  return { host, id, user, base, cmds, saved: { mqtt: host, mqtt_user: user, mqtt_id: id, mqtt_base: base } };
}

// "0.3.1" >= "0.3.0"
export function fwAtLeast(fw, min) {
  const a = String(fw || "").split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < b.length; i++) { const x = a[i] || 0; if (x !== b[i]) return x > b[i]; }
  return true;
}

// The web app's own MQTT setting -> the broker address a controller should use (blank if there is none)
export function appBrokerAddress(appMqtt) {
  return appMqtt?.enabled && !/^(localhost|127\.|::1)/.test(appMqtt.host || "") ? `${appMqtt.host}:${appMqtt.port}` : "";
}

// Tank size from the sensor's settings (height = bottom to full level, offset = sensor face to full level)
export function tankSize(sensorDev) {
  const set = sensorDev?.settings || {}, st = sensorDev?.status || {};
  const h = Number(set.height_cm || st.tank_height_cm);           // web app setting, else what the board said
  const off = Number(set.offset_cm ?? st.offset_cm ?? 25);
  return h > 0 ? { h, off: off >= 0 ? off : 25, id: sensorDev.device_id } : null;
}
const cm1 = (v) => `${Math.round(v * 10) / 10} cm`;
// 30 % of a 185 cm tank -> "55.5 cm of water · 154.5 cm below the sensor"
export function levelCm(pct, tank) {
  if (!tank) return null;
  const water = (tank.h * pct) / 100;
  return `= ${cm1(water)} of water · ${cm1(tank.off + tank.h - water)} below the sensor`;
}

// Tank picture with the LOW / HIGH marks where the sliders put them
export function TankPreview({ low, high, level, label = "Overhead tank", tank, sensorState }) {
  const at = (p) => (tank ? ` · ${Math.round((tank.h * p) / 100)} cm` : "");
  const now = sensorState === "error" ? " · sensor error" : sensorState === "offline" ? " · sensor offline"
    : level != null && level >= 0 ? ` · now ${Math.round(level)}%${tank ? ` (${Math.round((tank.h * level) / 100)} cm)` : ""}` : "";
  return (
    <div className="tank-preview">
      <div className="tp-tank">
        {level != null && level >= 0 && !sensorState && <div className="tp-water" style={{ height: `${Math.min(100, level)}%` }} />}
        <div className="tp-mark high" style={{ bottom: `${high}%` }}><span>OFF {high}%{at(high)}</span></div>
        <div className="tp-mark low" style={{ bottom: `${low}%` }}><span>ON {low}%{at(low)}</span></div>
      </div>
      <small>{label}{tank ? ` (${tank.h} cm deep)` : ""}{now}</small>
    </div>
  );
}

// One line that says where the link to this web app stands, and what to do about it
function linkVerdict({ dev, live, settling }) {
  const w = live?.wifi || {}, q = live?.mqtt || {}, s = live?.server || {};
  if (dev.online) return { tone: "ok", title: "Online and reporting", text: `Last report ${fmtTime(dev.last_seen)}. Wi-Fi, broker and key all work.` };
  if (dev.key_rejected || s.lastCode === 401) {
    return { tone: "bad", repair: true, title: "The web app refuses this controller's key",
      text: "The controller is connected, but the key saved on it doesn't match this web app. Repair link makes a new key and writes it over USB." };
  }
  if (settling) return { tone: "wait", title: "Reconnecting…", text: "After a Wi-Fi or link change the controller restarts its connection. It usually reports again within a minute; this page checks by itself." };
  if (live) {
    if (!w.ssid) return { tone: "bad", title: "No Wi-Fi set on the controller", text: "Pick the network and send its password below." };
    if (!w.connected) {
      return { tone: "bad", title: `Not connected to Wi-Fi “${w.ssid}”`,
        text: "Check the password (capitals matter), that the network has a 2.4 GHz side, and that the controller is in range. Pick the network again and retype the password." };
    }
    if (!s.key) return { tone: "bad", repair: true, title: "No server key on the controller", text: "Repair link makes a key and writes it over USB." };
    if (q.host && !q.connected) return { tone: "bad", title: `Wi-Fi is fine, but the controller can't reach the broker ${q.host}`, text: "Check the broker address, user name and password below, and that this PC has internet." };
    return { tone: "wait", title: "Wi-Fi and broker are connected", text: "Waiting for the first report to reach this web app…" };
  }
  return { tone: "idle", title: "Not reporting to this web app", text: "Plug the controller into this PC's USB port to see exactly why." };
}

function LinkVerdict({ verdict, onRepair, busy, usb }) {
  return (
    <div className={`link-verdict ${verdict.tone}`} role="status">
      <span className="lv-mark">{verdict.tone === "ok" ? "✓" : verdict.tone === "bad" ? "✗" : verdict.tone === "wait" ? "…" : "–"}</span>
      <div className="grow"><strong>{verdict.title}</strong><div className="small">{verdict.text}</div></div>
      {verdict.repair && <button type="button" onClick={onRepair} disabled={busy}>Repair link</button>}
      {verdict.repair && !usb && <span className="small muted">Choose “USB cable” first.</span>}
    </div>
  );
}

const TABS = [["levels", "Levels & safety", "gauge"], ["wifi", "Wi-Fi & web link", "wifi"], ["relays", "Motor & relays", "bolt"], ["test", "On-site test", "play"], ["history", "History", "clock"]];

export default function ConfigPanel({ dev, reloadDevices }) {
  const st = dev.status || {};
  const th = st.thresholds || {};
  const settings = dev.settings || {};
  const d = useDelivery(dev.device_id, dev.online ? "ota" : "usb");
  const [tab, setTab] = useState("levels");
  const [commands, reloadCmds] = useLoad(`/api/devices/${dev.device_id}/commands`, 10000);
  const [msg, setMsg] = useState(null);
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [settleUntil, setSettleUntil] = useState(0);        // after a link change: keep checking for a while
  const [, setBeat] = useState(0);
  const num = (v, dflt) => (v === "" || v == null ? dflt : Number(v));
  const [t, setT] = useState({
    low: num(th.low ?? settings.low, 30), high: num(th.high ?? settings.high, 95), gmin: num(th.gmin ?? settings.gmin, 20),
    maxrun: num(th.maxrun ?? settings.maxrun, 90), minoff: num(th.minoff ?? settings.minoff, 3),
    norise: num(th.norise ?? settings.norise, 10),
  });
  const [log] = useLoad(tab === "history" ? `/api/devices/${dev.device_id}/log` : null, 30000);
  const [wifi, setWifi] = useState({ ssid: settings.ssid || "", pass: "" });
  const [server, setServer] = useState(settings.server || "");
  const [relay2, setRelay2] = useState(settings.relay2 || "spare");
  const [motor, setMotor] = useState({ type: st.motor?.type?.toLowerCase() || settings.motor_type || "direct", pulseMs: Number(st.motor?.pulseMs || settings.pulse_ms || 1000) });
  const gapOk = t.high - t.low >= 10;
  const ohLive = (st.sensors || []).find((x) => x.type === "O");
  const overhead = ohLive?.level;
  const ohState = !ohLive ? null : ohLive.online === false ? "offline" : ohLive.level < 0 ? "error" : null;
  // tank sizes come from this controller's sensors (their height and offset settings)
  const [sensorDevs] = useLoad("/api/devices?kind=sensor");
  const linked = new Set((st.sensors || []).map((x) => x.id));   // sensors the controller itself lists
  const mySensor = (type) => sensorDevs?.find((x) => (x.motor_ctrl_id === dev.device_id || linked.has(x.device_id)) && x.tank_type === type);
  const ohTank = tankSize(mySensor("O"));
  const grTank = tankSize(mySensor("G"));

  async function run(cmds, okText, saveSettings) {
    if (!cmds.length) return setMsg({ ok: false, text: "Nothing changed." });
    setBusy(true); setMsg(null);
    try {
      const r = await d.send(cmds);
      setResults(r.results);
      if (saveSettings) await api(`/api/devices/${dev.device_id}`, { method: "PATCH", body: { settings: saveSettings } });
      if (r.ok && cmds.some((c) => /^SET (SSID|PASS|KEY|MQTT|SERVER)/i.test(c))) setSettleUntil(Date.now() + 90000);
      setMsg(r.ok ? { ok: true, text: r.usb ? `${okText} Written over USB and saved on the controller.` : `${okText} Queued: the controller applies it on its next Wi-Fi report.` }
        : { ok: false, text: `The controller refused some settings: ${r.failed.join("; ")}` });
      reloadDevices?.();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
    reloadCmds();
  }

  async function newKeyAndWrite() {
    if (!server) throw new Error("Enter the web app address first.");
    const k = await api(`/api/devices/${dev.device_id}/key`, { method: "POST" });
    await run([`SET SERVER ${server}`, `SET KEY ${k.device_key}`], "Web app link written.", { server });
  }

  // Live board state for the Wi-Fi and Motor tabs (re-read over USB every few seconds)
  const board = useLiveBoard(d, dev, tab === "wifi" || tab === "relays");
  const settling = settleUntil > Date.now() && !dev.online;
  useEffect(() => {
    if (!settleUntil) return undefined;
    const t = setInterval(() => {
      reloadDevices?.();                                   // look again every few seconds until it reports
      setBeat((x) => x + 1);
      if (Date.now() > settleUntil) setSettleUntil(0);
    }, 3000);
    return () => clearInterval(t);
  }, [settleUntil]); // eslint-disable-line react-hooks/exhaustive-deps
  const [serverInfo] = useLoad("/api/usb/server-info");
  const best = bestServerUrl(serverInfo?.urls, board.live?.wifi?.ip);
  useEffect(() => { if (!server && best) setServer(best); }, [best]); // eslint-disable-line react-hooks/exhaustive-deps
  const fwNow = board.live?.fw || st.fw || dev.fw_version;

  // MQTT broker (firmware 0.3.0+): the controller reports through it instead of calling this PC over HTTP
  const appMqtt = serverInfo?.mqtt;
  const appBroker = appBrokerAddress(appMqtt);
  const [mqtt, setMqtt] = useState({ host: settings.mqtt || "", user: settings.mqtt_user || "", pass: "", id: settings.mqtt_id || "", base: settings.mqtt_base || "" });
  const boardBroker = board.live?.mqtt?.host;
  useEffect(() => { if (!mqtt.host && (boardBroker || appBroker)) setMqtt((m) => ({ ...m, host: boardBroker || appBroker, user: m.user || board.live?.mqtt?.user || appMqtt?.user || "" })); }, [boardBroker, appBroker]); // eslint-disable-line react-hooks/exhaustive-deps
  const isAiota = appMqtt?.mode === "aiota";
  const mq = mqttLink(mqtt, isAiota);
  const mqttCmds = () => mq.cmds;
  const mqttSaved = () => mq.saved;
  async function newKeyAndWriteMqtt() {
    const k = await api(`/api/devices/${dev.device_id}/key`, { method: "POST" });
    await run([`SET KEY ${k.device_key}`, ...mqttCmds()], "MQTT link written.", mqttSaved());
  }

  async function repairLink() {
    if (d.mode !== "usb") return setMsg({ ok: false, text: "Choose “USB cable” above and plug the controller into this PC, then press Repair link." });
    if (mqtt.host.trim()) await newKeyAndWriteMqtt();
    else await newKeyAndWrite();
  }
  const verdict = linkVerdict({ dev, live: board.live, settling });

  return (
    <section className="card config-card">
      <div className="config-head">
        <div className="config-title">
          <span className="config-icon"><Icon name="chip" size={22} /></span>
          <div>
            <h2>Configure {dev.device_id}</h2>
            <div className="row wrap small muted"><Online on={dev.online} usbAt={st.usb_at} rejected={dev.key_rejected} /> fw {dev.fw_version || "—"} · last Wi-Fi report {dev.last_seen ? fmtTime(dev.last_seen) : "never"}{st.via === "usb" && st.usb_at ? ` · read over USB ${fmtTime(st.usb_at)}` : ""}</div>
          </div>
        </div>
      </div>

      <LinkVerdict verdict={verdict} onRepair={repairLink} busy={busy} usb={d.mode === "usb"} />

      <div className="tabs" role="tablist">
        {TABS.map(([k, label, icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => { setTab(k); setMsg(null); setResults([]); }}>
            <Icon name={icon} size={16} /> {label}
          </button>
        ))}
      </div>

      {tab === "test" ? <OnSiteTest controllerId={dev.device_id} d={d} dev={dev} onPushed={reloadDevices} /> : tab !== "history" && <DeliveryPicker d={d} online={dev.online} />}

      {tab === "levels" && (
        <form className="levels-layout" onSubmit={(e) => { e.preventDefault(); run(thresholdCommands(t, th), "Levels and limits sent.", t); }}>
          <div className="stack-sm">
            <h3>When the motor runs</h3>
            <Slider label="Motor ON when overhead tank is below" value={t.low} min={5} max={85} color="var(--warn)" cm={levelCm(t.low, ohTank)} onChange={(v) => setT({ ...t, low: v })} />
            <Slider label="Motor OFF when overhead tank reaches" value={t.high} min={20} max={100} color="var(--danger)" cm={levelCm(t.high, ohTank)} onChange={(v) => setT({ ...t, high: v })} />
            <Slider label="Never pump when ground tank is below" help="Dry-run protection for the pump" value={t.gmin} min={5} max={80} color="var(--water)"
              cm={grTank ? levelCm(t.gmin, grTank) : sensorDevs && !mySensor("G") ? "No ground sensor fitted, so this limit isn't used." : null} onChange={(v) => setT({ ...t, gmin: v })} />
            {sensorDevs && !ohTank && <div className="muted small">Enter the overhead tank's height on its sensor card (Sensor nodes, below) to see these levels in cm too.</div>}
            {!gapOk && <div className="warn">OFF level must be at least 10% above the ON level.</div>}
            <h3>Safety limits</h3>
            <Slider label="Longest single run" help="Stops with a fault if the tank hasn't filled by then" value={t.maxrun} min={5} max={240} step={5} unit=" min" onChange={(v) => setT({ ...t, maxrun: v })} />
            <Slider label="Rest between starts" help="Protects the pump from rapid on/off" value={t.minoff} min={1} max={60} unit=" min" onChange={(v) => setT({ ...t, minoff: v })} />
            {th.norise != null
              ? <Slider label="Stop if the water isn't rising after" unit={t.norise ? " min" : " (off)"} value={t.norise} min={0} max={60}
                  help="Dry-run stop: a fault if the overhead tank hasn't risen 2% in this time while the motor runs (pump dry, no water at the source, pipe blocked). 0 = off."
                  onChange={(v) => setT({ ...t, norise: v > 0 && v < 3 ? 3 : v })} />
              : <div className="muted small">Dry-run stop when the water isn't rising: needs controller firmware 0.3.6 or newer.</div>}
            <div className="row wrap">
              <button type="submit" disabled={!gapOk || busy}>{busy ? "Sending…" : "Send levels and limits"}</button>
              {th.low != null && <span className="muted small">On the controller now: ON {th.low}% · OFF {th.high}% · ground {th.gmin}%</span>}
            </div>
          </div>
          <TankPreview low={t.low} high={t.high} level={overhead} tank={ohTank} sensorState={ohState} />
        </form>
      )}

      {tab === "wifi" && (
        <div className="two-col">
          <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); run([`SET SSID ${wifi.ssid}`, `SET PASS ${wifi.pass}`], "Wi-Fi sent.", { ssid: wifi.ssid }); }}>
            <h3>Home Wi-Fi</h3>
            {d.mode === "ota" && (
              <div className="warn small">You are about to change the Wi-Fi <em>over the current Wi-Fi</em>. If the name or password is wrong, the controller can't be reached again from here. Choose <strong>USB cable</strong> above for this.</div>
            )}
            <WifiPicker label="Wi-Fi name (SSID)" value={wifi.ssid} onChange={(ssid) => setWifi({ ...wifi, ssid })} focusId="cfg-wifi-pass" required />
            <label>Wi-Fi password<input id="cfg-wifi-pass" type="password" value={wifi.pass} onChange={(e) => setWifi({ ...wifi, pass: e.target.value })} autoComplete="new-password" /></label>
            <div><button type="submit" disabled={busy}>Send Wi-Fi</button></div>
            <p className="muted small">The motor keeps working without Wi-Fi. Wi-Fi gives it the time (for schedules) and the link to this web app.</p>
          </form>
          <div className="stack-sm">
            <h3>Link to this web app: MQTT broker</h3>
            <label>Broker address<input value={mqtt.host} onChange={(e) => setMqtt({ ...mqtt, host: e.target.value })} placeholder="broker.example.com:1883" /></label>
            <div className="row wrap">
              <label>Broker user name (if it has one)<input value={mqtt.user} onChange={(e) => setMqtt({ ...mqtt, user: e.target.value })} autoComplete="off" /></label>
              <label>Broker password<input type="password" value={mqtt.pass} onChange={(e) => setMqtt({ ...mqtt, pass: e.target.value })} autoComplete="new-password" placeholder={mqtt.user ? "unchanged if left empty" : ""} /></label>
            </div>
            <div className="row wrap">
              <label>{isAiota ? "AIOTA device ID (dev_…)" : "Client ID (if the broker gives one)"}<input value={mqtt.id} onChange={(e) => setMqtt({ ...mqtt, id: e.target.value })} placeholder={isAiota ? "dev_xxxxxxxxxxxx" : dev.device_id} autoComplete="off" /></label>
              <label>Topic base (if the broker gives one)<input value={mqtt.base} onChange={(e) => setMqtt({ ...mqtt, base: e.target.value })} placeholder={mq.base || `wlc/${dev.device_id}`} autoComplete="off" /></label>
            </div>
            <p className="muted small">{isAiota && "On AIOTA, add a device for this controller and enter its device ID and password here; the user name and topics follow from the ID. "}
              The controller publishes to <code>{mq.base || `wlc/${dev.device_id}`}/telemetry</code> and listens on <code>…/cmd</code>.</p>
            <div className="row wrap">
              <ConfirmButton className="" disabled={busy || !mqtt.host.trim()} question="Write the MQTT link now?"
                detail="A new server key is made and written with the broker address; the old key stops working." yes="Yes, write link"
                onConfirm={newKeyAndWriteMqtt}>Write MQTT link (broker + new key)</ConfirmButton>
              <button className="ghost" disabled={busy || !mqtt.host.trim()} onClick={() => run(mqttCmds(), "Broker sent.", mqttSaved())}>Send broker only</button>
              <button className="ghost" disabled={busy} onClick={() => run(["SET MQTT OFF"], "MQTT switched off; the controller uses the HTTP address below.", { mqtt: "", mqtt_user: "" })}>Turn MQTT off</button>
            </div>
            <p className="muted small">
              Needs controller firmware 0.3.0 or newer{fwNow ? ` (this one has ${fwNow})` : ""}. Port 8883 uses TLS. Commands reach the controller at once.{" "}
              {appMqtt && (!appMqtt.enabled ? <strong>This web app has no MQTT link set yet (AIOTA_EMAIL or MQTT_HOST in backend/.env), so it won't hear the controller.</strong>
                : appMqtt.connected ? <>This web app is {isAiota ? `signed in to AIOTA (${appMqtt.host})` : `connected to ${appMqtt.host}:${appMqtt.port}`}.</>
                : <strong>This web app can't reach {isAiota ? `AIOTA (${appMqtt.host})` : `its broker ${appMqtt.host}:${appMqtt.port}`}{appMqtt.error ? `: ${appMqtt.error}` : ""}.</strong>)}
            </p>
            <h3>HTTP address (used when MQTT is off)</h3>
            <ServerUrl value={server} onChange={setServer} />
            {best && server !== best && <div className="small muted">On the controller's network this PC is <button className="small-btn" onClick={() => setServer(best)}>{best}</button></div>}
            <div className="row wrap">
              <ConfirmButton className="" disabled={busy || !server} question="Write the link now?"
                detail="A new server key is made and written with the address; the old key stops working." yes="Yes, write link"
                onConfirm={newKeyAndWrite}>Write link (address + new key)</ConfirmButton>
              <button className="ghost" disabled={busy || !server} onClick={() => run([`SET SERVER ${server}`], "Web app address sent.", { server })}>Send address only</button>
            </div>
            <p className="muted small">The controller reports every 30 s to this address with its key; that is what makes it show <strong>Online</strong> here.</p>
          </div>
          <div className="link-live full">
            <div className="card-head"><h3 className="no-top">Link check {board.usb ? "(live from the board)" : "(last report)"}</h3>{board.usb && <span className="live-badge"><i />Live</span>}</div>
            <LiveLink live={board.live} err={board.err} usb={board.usb} devOnline={dev.online} lastSeen={dev.last_seen} best={best} onUseAddress={setServer} />
          </div>
        </div>
      )}

      {tab === "relays" && (
        <div className="stack">
          <div className="card-head"><h3 className="no-top">Relays now {board.usb ? "(live from the board)" : "(last report)"}</h3>{board.usb && <span className="live-badge"><i />Live</span>}</div>
          <LiveRelays live={board.live} err={board.err} usb={board.usb} chosen={motor.type} pulseMs={motor.pulseMs} fw={fwNow} />
          <h3>How is the motor switched?</h3>
          <MotorConnection type={motor.type} pulseMs={motor.pulseMs} onChange={setMotor} />
          <div className="row wrap">
            <button disabled={busy} onClick={() => {
              const plan = motorPlan(motor.type, motor.pulseMs, fwNow);
              if (plan.problem) return setMsg({ ok: false, text: plan.problem.replace(" Everything else was written.", "") });
              if (!plan.cmds.length) {
                api(`/api/devices/${dev.device_id}`, { method: "PATCH", body: { settings: { motor_type: motor.type, pulse_ms: motor.pulseMs } } }).then(() => reloadDevices?.());
                return setMsg({ ok: true, text: `Saved. This firmware (${fwNow || "unknown"}) already switches Relay 1 directly, which is right for ${MOTOR_TYPES[motor.type].title.toLowerCase()}: nothing to send.` });
              }
              run(plan.cmds, `Motor set to ${MOTOR_TYPES[motor.type].title.toLowerCase()}.`,
                { motor_type: motor.type, pulse_ms: motor.pulseMs, ...(motor.type === "starter" ? { relay2: "stop" } : {}) });
            }}>
              {busy ? "Sending…" : "Send motor setting"}</button>
            {(st.motor?.type || settings.motor_type) && <span className="muted small">Now: {MOTOR_TYPES[(st.motor?.type || settings.motor_type).toLowerCase()]?.title || st.motor?.type}</span>}
          </div>
        </div>
      )}

      {tab === "relays" && motor.type !== "starter" && (
        <div className="relay-grid">
          <div className="relay-card fixed"><span className="relay-num">1</span><div><strong>Relay 1</strong><div className="muted small">Motor (fixed)</div></div></div>
          <div className="relay-card">
            <span className="relay-num">2</span>
            <div className="grow">
              <strong>Relay 2</strong>
              <div className="seg">
                {[["spare", "Spare"], ["motor2", "Second motor"], ["valve", "Valve"]].map(([v, l]) => (
                  <button key={v} className={relay2 === v ? "active" : ""} onClick={() => setRelay2(v)}>{l}</button>
                ))}
              </div>
            </div>
          </div>
          <div><button className="ghost" onClick={async () => {
            try {
              await api(`/api/devices/${dev.device_id}`, { method: "PATCH", body: { settings: { relay2 } } });
              setMsg({ ok: true, text: "Relay assignment saved." });
              reloadDevices?.();
            } catch (e) { setMsg({ ok: false, text: e.message }); }
          }}>Save relays</button></div>
        </div>
      )}

      {tab === "history" && <ControllerLog log={log} fw={dev.fw_version} />}
      {tab === "history" && (
        !commands?.length ? <div className="muted small">No Wi-Fi (OTA) commands yet.</div> : (
          <div className="table-scroll">
            <h3>Commands sent from the web app</h3>
            <table>
              <thead><tr><th>Command</th><th>Status</th><th>Controller's reply</th><th>Queued</th></tr></thead>
              <tbody>
                {commands.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{/^SET (PASS|KEY)/i.test(c.text) ? `${c.text.split(" ").slice(0, 2).join(" ")} ********` : c.text}</td>
                    <td><span className={`pill pill-cmd-${c.status}`}>{c.status}</span></td>
                    <td>{c.result || "—"}</td>
                    <td>{fmtTime(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab !== "test" && tab !== "history" && (
        <>
          <Msg msg={msg} />
          <Results results={results} />
          {d.mode === "usb" && <UsbLog />}
        </>
      )}
    </section>
  );
}

// Web app address the controller should post to, with this PC's network addresses offered
export function ServerUrl({ value, onChange }) {
  const [info] = useLoad("/api/usb/server-info");
  return (
    <label>Web app address (this PC on the home / site network)
      <input className="mono" value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="http://192.168.1.7:8000" list="server-urls" />
      <datalist id="server-urls">{info?.urls?.map((u) => <option key={u} value={u} />)}</datalist>
      {!value && info?.urls?.[0] && <button type="button" className="small-btn" onClick={() => onChange(info.urls[0])}>Use {info.urls[0]}</button>}
    </label>
  );
}

// The controller's own event log (firmware 0.3.6+): also what happened while it was offline
function ControllerLog({ log, fw }) {
  const tone = (t) => /fault|not rising|failed|lost|rejected|crash|watchdog|dip/i.test(t) ? "warn-text" : /MOTOR ON/.test(t) ? "ok-text" : "";
  return (
    <div className="stack-sm">
      <h3>Controller's own log</h3>
      {!log ? <div className="muted small">Loading…</div> : !log.length ? (
        <div className="muted small">Nothing yet. {fw && !fwAtLeast(fw, "0.3.6") ? `The controller runs ${fw}; the log needs 0.3.6 or newer.` : "Events appear here with the controller's next report."}</div>
      ) : (
        <div className="table-scroll log-table">
          <table>
            <thead><tr><th>When</th><th>What happened</th></tr></thead>
            <tbody>
              {log.map((e) => (
                <tr key={e.n}>
                  <td className="nowrap" title={e.time_known ? "" : "The controller didn't know the time yet (no Wi-Fi since it started); this is when the web app received it."}>
                    {fmtTime(e.ts)}{!e.time_known && <span className="muted"> (about)</span>}
                    {new Date(e.received_at) - new Date(e.ts) > 10 * 60 * 1000 && <div className="muted small">while offline</div>}
                  </td>
                  <td className={tone(e.text)}>{e.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
