// On-site test for one motor controller: live status (over USB, or the last Wi-Fi report),
// relay clicks, a short motor run, fault reset, any command. Every action shows the controller's own reply.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import { SENSOR_OFFLINE_S, statusFromServer, statusFromUsb, usbLink } from "../../lib/usbLink.js";
import { flagText, fmtTime } from "../common.jsx";
import Icon from "../Icon.jsx";
import { DeliveryPicker } from "./delivery.jsx";
import { Results, UsbLog } from "./UsbBar.jsx";

const ACTIONS = [
  { key: "r1", icon: "bolt", title: "Click relay 1", desc: "1 s pulse on the motor relay. You should hear a click.", cmds: ["TEST RELAY 1"] },
  { key: "r2", icon: "bolt", title: "Click relay 2", desc: "1 s pulse on the spare relay.", cmds: ["TEST RELAY 2"] },
  { key: "on", icon: "play", title: "Test run: motor ON", desc: "Starts the motor if the tanks allow it (stops by itself after 20 min).", cmds: ["MOTOR ON"], tone: "go" },
  { key: "off", icon: "stop", title: "Motor OFF, back to auto", desc: "Stops the test run and returns to automatic control.", cmds: ["MOTOR OFF", "MODE AUTO"], tone: "stop" },
  { key: "fault", icon: "refresh", title: "Clear fault", desc: "After a max-run-time fault is fixed.", cmds: ["FAULT RESET"] },
  { key: "auto", icon: "refresh", title: "Resume auto", desc: "Ends the 60 min pause after a manual Motor OFF: the levels control the motor again.", cmds: ["MODE AUTO"] },
];

// Why the motor is OFF although the overhead tank is below the ON level (same rules as the firmware)
export function autoBlock(live) {
  const m = live?.motor || {}, th = live?.thresholds || {};
  if (!live || m.on || m.fault || th.low == null) return null;
  const oh = (live.sensors || []).find((s) => s.type === "O");
  if (!oh || !oh.online || oh.level < 0 || oh.level >= th.low) return null;
  const gr = (live.sensors || []).find((s) => s.type === "G");
  if (m.mode === "PAUSED") return { paused: true, text: `The tank is at ${Math.round(oh.level)}%, below ON ${th.low}%, but automatic control is paused because Motor OFF was pressed. It stays paused for 60 min after that press, or press Resume auto now.` };
  if (gr && (!gr.online || (gr.level >= 0 && gr.level <= th.gmin))) return { text: `The tank is below ON ${th.low}%, but the ground tank is ${!gr.online ? "offline" : `low (${Math.round(gr.level)}%)`}: dry-run protection keeps the motor off.` };
  return { text: `The tank is below ON ${th.low}%: the motor starts once the rest time after the last stop or power-up (${th.minoff ?? 3} min) is over.` };
}

function signal(rssi) {
  if (!rssi) return 0;
  return rssi > -70 ? 4 : rssi > -85 ? 3 : rssi > -100 ? 2 : 1;
}

export function SignalBars({ rssi }) {
  const n = signal(rssi);
  return (
    <span className="sig" title={rssi ? `${rssi} dBm` : "no signal yet"}>
      {[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} style={{ height: 4 + i * 3 }} />)}
    </span>
  );
}

// 6875 -> "1 h 54 min"
export function agoText(sec) {
  if (sec == null || sec < 0) return "";
  if (sec < 90) return `${sec} s`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return `${Math.round(h / 24)} days`;
}

export function LiveStatus({ live, title, onResume }) {
  if (!live) return null;
  const block = autoBlock(live);
  const m = live.motor || {};
  const th = live.thresholds || {};
  const sensors = live.sensors || [];
  return (
    <div className="live-grid">
      <div className={`live-motor ${m.on ? "on" : ""}`}>
        <div className="live-motor-icon"><span className="fan" /></div>
        <div>
          <div className="live-big">Motor {m.on ? "ON" : "OFF"}</div>
          <div className="muted small">{m.fault ? <span className="warn">Fault: {m.fault}</span> : m.mode === "PAUSED" ? "Auto paused (manual OFF)" : "Automatic mode"}{m.reason && m.reason !== "-" ? ` · ${m.reason}` : ""}</div>
          {th.low != null && <div className="muted small">ON below {th.low}% · OFF at {th.high}% · ground min {th.gmin}%</div>}
          {block && (
            <div className="hint warn-hint">
              {block.text}
              {block.paused && onResume && <div><button className="small-btn" onClick={onResume}>Resume auto now</button></div>}
            </div>
          )}
        </div>
      </div>
      <div className="live-links">
        <div><Icon name="wifi" size={16} /> {live.wifi?.connected ? <>Wi-Fi <strong>{live.wifi.ssid || "connected"}</strong>{live.wifi.ip ? ` · ${live.wifi.ip}` : ""}</> : live.wifi?.ssid ? <span className="warn">Wi-Fi “{live.wifi.ssid}” not connected</span> : <span className="muted">No Wi-Fi set</span>}</div>
        {live.via !== "wifi" && live.wifi?.ssid && !live.wifi?.connected && (
          <div className="hint">Check the Wi-Fi password (write it again in step 5), that the router has a <strong>2.4 GHz</strong> network (the ESP32 can't use 5 GHz), and that the controller is in range. It retries by itself.</div>
        )}
        <div><Icon name="link" size={16} /> {live.via === "wifi"
          ? live.online ? <>Web app link <strong className="ok-text">reporting</strong> · {fmtTime(live.lastSeen)}</> : <span className="warn">Not reporting to the web app{live.lastSeen ? ` since ${fmtTime(live.lastSeen)}` : " yet"}</span>
          : !live.server?.url ? <span className="warn">The controller doesn't know this web app's address yet: write it in step 5 (Write configuration)</span>
          : !live.server?.key ? <span className="warn">No server key on the controller yet: write the configuration again in step 5</span>
          : !live.wifi?.connected ? <span className="muted">Web app link set ({live.server.url}): it reports once Wi-Fi connects</span>
          : live.server.lastCode === 200 ? <>Web app link <strong className="ok-text">OK</strong> · {live.server.url}</>
          : live.server.lastCode === 401 ? <span className="warn">Web app rejected the key: write a new key</span>
          : live.server.lastCode ? <span className="warn">Can't reach {live.server.url} ({live.server.lastCode})</span>
          : <span className="muted">Waiting for the first report to {live.server.url}</span>}</div>
        {title && <div className="muted small">{title}</div>}
      </div>
      <div className="live-sensors">
        {!sensors.length && <div className="muted small">No sensors linked on the controller yet (SENSOR ADD).</div>}
        {sensors.map((s) => {
          const lv = s.level != null && s.level >= 0 ? Math.min(100, s.level) : null;
          return (
            <div className={`live-sensor ${s.online ? "" : "offline"}`} key={s.id}>
              <div className="live-tank"><div style={{ height: `${lv ?? 0}%` }} /></div>
              <div className="grow">
                <div className="row wrap"><strong className="mono">{s.id}</strong><span className="pill">{s.type === "G" ? "Ground" : "Overhead"}</span></div>
                <div className="small">
                  {lv == null ? <span className="muted">{s.age_s == null || s.age_s < 0 ? "Not heard over LoRa yet" : "Heard, but it can't measure the water"}</span> : <strong>{Math.round(lv)}%</strong>}
                  {s.distance_mm > 0 ? <span className="muted"> · {(s.distance_mm / 10).toFixed(1)} cm to water</span> : null}
                  {s.flags ? <span className="warn"> · {flagText(s.flags)}</span> : null}
                </div>
                <div className="row small muted">
                  <SignalBars rssi={s.rssi} />{s.rssi ? `${s.rssi} dBm` : "—"}
                  <span className={`dot ${s.online ? "on" : "off"}`}>{s.online ? "Online" : "Offline"}</span>
                  {s.age_s != null && s.age_s >= 0 && <span>last heard {agoText(s.age_s)} ago</span>}
                </div>
                {lv == null && (s.age_s == null || s.age_s < 0) && (
                  <div className="hint">Check the sensor has power and its antenna fitted, and that it was written over USB with this home's network ID and this controller's ID (step 5, Sensor nodes).</div>
                )}
                {!s.online && s.age_s >= 180 && s.age_s < 330 && (
                  <div className="hint">Probably just a steady level: the sensor sends only when the level changes by 1 % or every 5 min. Controller firmware before 0.2.2 already calls it offline after 3 min (and won't start the motor); 0.2.2 waits {Math.round(SENSOR_OFFLINE_S / 60)} min.</div>
                )}
                {!s.online && s.age_s >= 330 && (
                  <div className="hint warn-hint">
                    <strong>The controller hasn't heard this sensor for {agoText(s.age_s)}</strong>, so {lv != null ? `${Math.round(lv)}% is an old reading, not the tank now` : "there is no level"}.
                    The sensor's LoRa packets aren't reaching the controller. Check: the sensor has power (battery / adapter) and is running;
                    both antennas are screwed on (never power a LoRa module without its antenna); the distance and walls between them;
                    and that the sensor was written with this controller's ID and network ID (plug the sensor in by USB and press INFO:
                    “Last ACK: none” means the controller isn't answering it).
                  </div>
                )}
                {lv == null && s.age_s >= 0 && s.online && (
                  <div className="hint warn-hint">
                    <strong>Radio is fine, but the probe hears no echo.</strong> The sensor sent “error” instead of a level, so the controller will not trust it.
                    <details className="sensor-fix-more">
                      <summary>How to fix it</summary>
                      <ol className="sensor-fix">
                        <li><b>Check the connections are firm.</b> HC-SR04: push its 4 jumper wires fully onto the pins. Waterproof SR04M-2: unplug its probe's 2-pin plug and click it back in. A loose contact is the most common cause (the module answers but hears no echo).</li>
                        <li>Something flat and solid is <b>30 cm to 4 m</b> straight in front of the probe (water or a board). Closer than 20-25 cm is its blind zone.</li>
                        <li>Wiring (HC-SR04): VCC to 5 V, GND to GND, Trig to GPIO 33, Echo to GPIO 32 through the divider (2 k in series, 2.2 k to GND). The SR04M-2 is wired the same way with RX = Trig and TX = Echo.</li>
                        <li>SR04M-2 only: the module's mode-resistor pad (R19 or R27, by board) is empty.</li>
                        <li>Plug the sensor in by USB, open a serial monitor (115200 baud) and type <b>PROBE</b>, then <b>LIVE</b> while moving a board in front of the probe: it says exactly what the module hears.</li>
                      </ol>
                    </details>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function OnSiteTest({ controllerId, d, dev, registered = true, onPushed }) {
  const [live, setLive] = useState(null);
  const [liveErr, setLiveErr] = useState("");
  const [auto, setAuto] = useState(false);
  const [act, setAct] = useState({});
  const [results, setResults] = useState([]);
  const [free, setFree] = useState("");
  const timer = useRef(null);

  async function readLive() {
    setLiveErr("");
    try {
      let j = await usbLink.status();
      if (j.deviceId && controllerId && j.deviceId.toUpperCase() !== controllerId) {
        const other = j.deviceId;
        setLiveErr("");
        setLive(null);
        j = (await usbLink.findBoard(controllerId)) || { ...j, deviceId: other };
      }
      if (j.deviceId && controllerId && j.deviceId.toUpperCase() !== controllerId) {
        setLiveErr(`The board on USB is ${j.deviceId}${j.device === "sensor" ? " (a sensor node)" : ""}, not ${controllerId}. No other USB port has ${controllerId} either: plug the controller in (or pick its port above).`);
        setLive(null);
        setAuto(false);
        return;
      }
      setLive(statusFromUsb(j));
      if (registered) {
        await api(`/api/devices/${controllerId}/usb-status`, { method: "POST", body: j }).then(() => onPushed?.()).catch(() => {});
      }
    } catch (e) { setLiveErr(e.message); setAuto(false); }
  }

  useEffect(() => {
    clearInterval(timer.current);
    if (auto && d.mode === "usb") timer.current = setInterval(readLive, 5000);
    return () => clearInterval(timer.current);
  }, [auto, d.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Over USB: read the board straight away and keep it fresh, no button press needed
  useEffect(() => {
    if (d.mode !== "usb") return;
    readLive();
    setAuto(true);
  }, [d.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // OTA: follow the queued commands until the controller has answered them
  const pendingIds = results.filter((r) => r.pending && r.id).map((r) => r.id);
  useEffect(() => {
    if (!pendingIds.length) return undefined;
    const t = setInterval(async () => {
      const list = await api(`/api/devices/${controllerId}/commands`).catch(() => null);
      if (!list) return;
      setResults((rs) => rs.map((r) => {
        const c = r.id && list.find((x) => x.id === r.id);
        if (!c || c.status === "pending") return r;
        if (c.status === "sent") return { ...r, reply: "delivered, waiting for the result…" };
        return { ...r, pending: false, ok: c.status === "done", reply: c.result || c.status };
      }));
    }, 4000);
    return () => clearInterval(t);
  }, [pendingIds.join(","), controllerId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(key, cmds) {
    setAct((a) => ({ ...a, [key]: { state: "busy" } }));
    try {
      const r = await d.send(cmds);
      setResults((rs) => [...r.results, ...rs].slice(0, 30));
      const last = r.results[r.results.length - 1];
      setAct((a) => ({ ...a, [key]: { state: r.usb ? (r.ok ? "ok" : "bad") : "queued", reply: r.usb ? (r.ok ? last?.reply : r.failed.join("; ")) : "Queued for Wi-Fi" } }));
      if (r.usb && d.mode === "usb") setTimeout(readLive, 600);
    } catch (e) {
      setAct((a) => ({ ...a, [key]: { state: "bad", reply: e.message } }));
    }
  }

  const shown = d.mode === "usb" ? live : statusFromServer(dev);
  const noWifi = d.mode !== "usb" && !dev?.online;
  return (
    <div className="stack">
      <DeliveryPicker d={d} online={!!dev?.online} />

      <div className="live-card">
        <div className="card-head">
          <h3 className="no-top">Live status {d.mode === "usb" ? "(from the board over USB)" : shown?.via === "usb-saved" ? `(last read over USB${shown.usbAt ? `, ${fmtTime(shown.usbAt)}` : ""})` : "(last Wi-Fi report)"}</h3>
          {d.mode === "usb" ? (
            <div className="row wrap">
              <button className="ghost" onClick={readLive}><Icon name="refresh" size={16} /> Read live status</button>
              <label className="switch"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); if (e.target.checked) readLive(); }} /><span />Auto every 5 s</label>
            </div>
          ) : <span className={`dot ${dev?.online ? "on" : "off"}`}>{dev?.online ? "Reporting over Wi-Fi" : "Not reporting over Wi-Fi"}</span>}
        </div>
        {noWifi && (
          <div className="no-live">
            <div className="grow">
              <strong>These aren't live readings.</strong>{" "}
              {dev?.last_seen ? `The controller last reported over Wi-Fi ${fmtTime(dev.last_seen)}.` : "The controller has never reported to this web app over Wi-Fi."}
              {shown?.server?.lastCode < 0 && " Its reports can't reach this PC (usually Windows Firewall blocking port 8000: see the Wi-Fi & web link tab for the fix)."}
              {" "}Plug the controller in by USB to read it live now.
            </div>
            <button onClick={() => d.setMode("usb")}><Icon name="usb" size={16} /> Read live over USB</button>
          </div>
        )}
        {liveErr && <div className="msg error">{liveErr}</div>}
        {d.mode === "usb" && !live && !liveErr && <div className="muted small"><span className="spinner sm" /> Reading the board…</div>}
        {shown ? <LiveStatus live={shown} onResume={() => run("auto", ["MODE AUTO"])} /> : (
          <div className="empty-live">
            {d.mode === "usb"
              ? "Press “Read live status” to see the motor, the sensors' levels, LoRa signal and the Wi-Fi link straight from the controller."
              : "No Wi-Fi report from this controller yet. It reports once it has Wi-Fi, the web app address and its server key (Write configuration step). Until then, test over USB."}
          </div>
        )}
      </div>

      <div className="test-grid">
        {ACTIONS.map((a) => {
          const s = act[a.key] || {};
          return (
            <button key={a.key} className={`test-card ${a.tone || ""} ${s.state || ""}`} onClick={() => run(a.key, a.cmds)} disabled={s.state === "busy"}>
              <span className="test-icon"><Icon name={a.icon} size={20} /></span>
              <strong>{a.title}</strong>
              <span className="small">{a.desc}</span>
              <span className="test-state">
                {s.state === "busy" ? <><span className="spinner sm" /> Sending…</>
                  : s.state === "ok" ? <>✓ {s.reply}</>
                  : s.state === "bad" ? <>✗ {s.reply}</>
                  : s.state === "queued" ? <>⏳ {s.reply}</> : "Tap to run"}
              </span>
            </button>
          );
        })}
      </div>

      <form className="row" onSubmit={(e) => { e.preventDefault(); if (free.trim()) run("free", [free.trim()]); setFree(""); }}>
        <input className="mono" placeholder="Any command, e.g. SENSOR ADD SN-E584F4 OVERHEAD" value={free} onChange={(e) => setFree(e.target.value)} />
        <button type="submit">Send</button>
      </form>
      <Results results={results} />
      {d.mode === "usb" && <UsbLog />}
    </div>
  );
}
