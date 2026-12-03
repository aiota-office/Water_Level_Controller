// Owner dashboard: live tank levels, the motor with ON / OFF / Auto and what the controller did with each press,
// the next schedule, and today's numbers. Polls the controller's live state every 3 s.
// Texts go through t() so the page can show English, Hindi, Marathi or Kannada.
import { tankName } from "../../lib/tanks.js";
import { ServiceBanner } from "./OwnerExtras.jsx";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { PageHead, flagText, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ForecastCard, useSmart } from "../../components/SmartCards.jsx";
import { MeterLive } from "../../components/MeterBits.jsx";
import SiteScene, { Safe3D } from "../../components/three/SiteScene.jsx";
import { useT } from "../../i18n/index.js";
import { ControllerPicker, NoController, useController } from "./useController.jsx";
import { clock, nextSchedule, durationMin, useLive, useNow } from "./live.js";

// "4 h ago", "just now" ... in the chosen language
function ago(secs, t) {
  if (secs == null) return t("never");
  if (secs < 5) return t("just now");
  if (secs < 90) return t("{n} s ago", { n: Math.round(secs) });
  if (secs < 5400) return t("{n} min ago", { n: Math.round(secs / 60) });
  if (secs < 172800) return t("{n} h ago", { n: Math.round(secs / 3600) });
  return t("{n} days ago", { n: Math.round(secs / 86400) });
}
// "4 h", "12 min" (no "ago")
function span(secs, t) {
  if (secs < 90) return `${Math.round(secs)} ${t("s")}`;
  if (secs < 5400) return `${Math.round(secs / 60)} ${t("min")}`;
  if (secs < 172800) return `${Math.round(secs / 3600)} ${t("h")}`;
  return `${Math.round(secs / 86400)} ${t("days")}`;
}
function dur(min, t) {
  return min < 60 ? `${min} ${t("min")}` : `${Math.floor(min / 60)} ${t("h")}${min % 60 ? ` ${min % 60} ${t("min")}` : ""}`;
}

export default function OwnerHome() {
  const { user } = useAuth();
  const t = useT();
  const ctl = useController();
  return (
    <div className="stack">
      <PageHead title={`${t("Hello")}${user.name ? `, ${user.name.split(" ")[0]}` : ""}`} sub={t("Your tanks and motor, live")}>
        <ControllerPicker {...ctl} />
      </PageHead>
      <NoController devices={ctl.devices} />
      {ctl.dev && <AlertBanner deviceId={ctl.dev.device_id} />}
      {ctl.dev && <LiveSite key={ctl.dev.device_id} deviceId={ctl.dev.device_id} />}
    </div>
  );
}

// "phone and email" - the channels that really delivered these alerts
function sentBy(alerts, t) {
  const got = new Set(alerts.flatMap((a) => Object.entries(a.sent || {}).filter(([, v]) => String(v).startsWith("sent")).map(([k]) => k)));
  const words = [got.has("sms") || got.has("whatsapp") ? t("phone") : null, got.has("email") ? t("email") : null].filter(Boolean);
  return words.join(` ${t("and")} `);
}

// Active alerts of this controller, on top of the dashboard (they are also sent by SMS / email automatically)
function AlertBanner({ deviceId }) {
  const t = useT();
  const [alerts] = useLoad(`/api/alerts?active=true&controller=${deviceId}`, 15000);
  if (!alerts?.length) return null;
  const critical = alerts.some((a) => a.level === "critical");
  return (
    <div className={`alert-banner ${critical ? "critical" : ""}`} role="alert">
      <Icon name="alert" size={20} />
      <span>
        {alerts.map((a) => (
          <span key={a.id} className="alert-line"><strong>{a.title}</strong><small>{a.text}</small></span>
        ))}
        {sentBy(alerts, t) && <small className="alert-sent">{t("We also sent this to your {where}.", { where: sentBy(alerts, t) })}</small>}
      </span>
    </div>
  );
}

function Bars({ rssi, down }) {
  const t = useT();
  const worst = rssi && down ? Math.min(rssi, down) : rssi;   // a link is only as good as its weaker direction
  const n = !worst ? 0 : worst > -70 ? 4 : worst > -85 ? 3 : worst > -100 ? 2 : 1;
  const title = !rssi ? t("No signal yet") : `${rssi} dBm` + (down ? ` / ${down} dBm` : "");
  return (
    <span className="sig" title={title}>
      {[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} style={{ height: 4 + i * 3 }} />)}
    </span>
  );
}

// Sensor battery (sensor firmware 0.2.0+): one Li-ion cell, about 3.3 V empty to 4.2 V full
function Battery({ mv }) {
  const t = useT();
  const pct = Math.max(0, Math.min(100, Math.round((mv - 3300) / 9)));
  const low = pct <= 20;
  return (
    <span className={`batt ${low ? "low" : ""}`} title={`${(mv / 1000).toFixed(2)} V (${pct}%)`}>
      <span className="batt-shell"><i style={{ width: `${pct}%` }} /></span> {pct}%{low && ` · ${t("charge soon")}`}
    </span>
  );
}

const cm = (v) => (v >= 100 ? `${(v / 100).toFixed(2).replace(/\.?0+$/, "")} m` : `${Math.round(v)} cm`);

const n1 = (v) => (Math.round(v * 10) / 10).toString();      // 13.8, 27, 0.5 ...

// The working behind the percentage, with this tank's own numbers. It re-calculates every time the live data refreshes.
function LevelMath({ sensor, tank, level }) {
  const t = useT();
  const H = tank?.height_cm > 0 ? tank.height_cm : null;
  const off = tank?.offset_cm != null ? tank.offset_cm : null;
  const d = sensor && sensor.distance_mm > 0 ? sensor.distance_mm / 10 : null;
  const calibrated = tank && ((tank.scale != null && Number(tank.scale) !== 1) || (tank.trim != null && Number(tank.trim) !== 0));
  const ready = H != null && off != null && d != null;
  const depth = ready ? H - (d - off) : null;
  const raw = ready ? (depth / H) * 100 : null;
  const shown = raw == null ? null : Math.max(0, Math.min(100, raw));
  return (
    <div className="level-math" role="region" aria-label={t("How the water level is worked out")}>
      <h3>{t("How the water level is worked out")}</h3>
      <p className="muted small">{t("The sensor sits above the water and measures the distance down to the surface. The level comes from that distance.")}</p>
      <ol className="math-steps">
        <li>
          <span className="math-label">{t("1. Distance from the sensor to the water")}</span>
          <span className="math-eq">d = <strong>{d != null ? `${n1(d)} cm` : "—"}</strong></span>
          {calibrated && <span className="math-note">{t("includes this sensor's calibration")}</span>}
        </li>
        <li>
          <span className="math-label">{t("2. Water depth = tank height − (d − offset)")}</span>
          <span className="math-eq">{ready ? <>{n1(H)} − ({n1(d)} − {n1(off)}) = <strong>{n1(depth)} cm</strong></> : <>{H != null ? n1(H) : "height"} − (d − {off != null ? n1(off) : "offset"})</>}</span>
          <span className="math-note">{t("Height {h}: tank bottom to the full line. Offset {o}: sensor face to the full line.", { h: H != null ? `${n1(H)} cm` : "—", o: off != null ? `${n1(off)} cm` : "—" })}</span>
        </li>
        <li>
          <span className="math-label">{t("3. Level % = depth ÷ height × 100")}</span>
          <span className="math-eq">{ready ? <>{n1(depth)} ÷ {n1(H)} × 100 = <strong>{n1(raw)} %</strong></> : "depth ÷ height × 100"}</span>
          {ready && raw !== shown && <span className="math-note">{raw > 100 ? t("Above the full line, so it is shown as 100 %.") : t("Below the bottom, so it is shown as 0 %.")}</span>}
        </li>
      </ol>
      <div className={`math-result ${shown == null ? "none" : ""}`}>
        {shown != null ? <>{t("Level now")}: <strong>{Math.round(shown)} %</strong> · {t("water about")} <strong>{n1(Math.max(0, Math.min(H, depth)))} cm</strong> {t("deep")}</>
          : sensor && sensor.level < 0 ? t("No level right now: the sensor got no usable echo (nothing in range, or something closer than its minimum distance). Check the sensor.")
          : H == null ? t("The tank height isn't entered yet, so the technician needs to set it.")
          : off == null ? t("The sensor offset isn't entered yet, so the technician needs to set it.")
          : t("Waiting for the sensor's first reading.")}
      </div>
      {ready && level != null && Math.abs(level - shown) > 1 && <div className="muted small">{t("The sensor reported {x} %. The small difference is rounding or a newer reading.", { x: n1(level) })}</div>}
    </div>
  );
}

function TankCard({ title, sensor, kind, th, motorOn, ageS, tank }) {
  const t = useT();
  const [showMath, setShowMath] = useState(false);
  const level = sensor && sensor.level >= 0 ? Math.min(100, sensor.level) : null;
  const prev = useRef(level);
  const [trend, setTrend] = useState(0);
  useEffect(() => {
    if (level != null && prev.current != null && Math.abs(level - prev.current) >= 0.5) setTrend(level > prev.current ? 1 : -1);
    prev.current = level;
  }, [level]);

  let state = "No reading yet", tone = "muted";
  if (sensor && sensor.level < 0) { state = "Sensor error"; tone = "bad"; }
  else if (level != null && kind === "O") {
    if (th.high != null && level >= th.high) { state = "Full"; tone = "ok"; }
    else if (motorOn) { state = "Filling"; tone = "info"; }
    else if (th.low != null && level < th.low) { state = "Low: motor will start"; tone = "warn"; }
    else { state = "Normal"; tone = "ok"; }
  } else if (level != null && kind === "X") {
    state = "Normal"; tone = "ok";                      // an "other" tank is only watched, the motor ignores it
  } else if (level != null) {
    if (th.gmin != null && level <= th.gmin) { state = "Low: pump protected"; tone = "warn"; }
    else { state = motorOn ? "Supplying" : "Normal"; tone = motorOn ? "info" : "ok"; }
  }
  const stale = ageS != null && ageS > 180;
  const height = tank?.height_cm > 0 ? tank.height_cm : null;
  const depth = height && level != null ? (level / 100) * height : null;
  return (
    <section className={`card tank-card ${stale ? "stale" : ""}`}>
      <div className="tank-card-head">
        <h2>{title}</h2>
        <span className="row" style={{ gap: 8 }}>
          <span className={`tank-state ${tone}`}>{t(state)}</span>
          <button type="button" className={`info-btn ${showMath ? "on" : ""}`} onClick={() => setShowMath(!showMath)} aria-expanded={showMath}
            aria-label={t("How the water level is worked out")} title={t("How the water level is worked out")}><Icon name="info" size={16} /></button>
        </span>
      </div>
      <div className="tank-card-body">
        <div className="tank-ruler" title={height ? `${t("Tank height")} ${height} cm` : t("Tank height not entered")}>
          <span className="ruler-cap" /><span className="ruler-line" /><span className="ruler-label">{height ? cm(height) : "?"}</span><span className="ruler-line" /><span className="ruler-cap" />
        </div>
        <div className="big-tank" role="img" aria-label={`${title}: ${level == null ? t("No reading yet") : `${Math.round(level)} %`}`}>
          <div className={`big-water ${motorOn && kind === "O" ? "filling" : ""}`} style={{ height: `${level ?? 0}%` }}><i /><i /></div>
          {kind === "O" && th.high != null && <div className="big-mark high" style={{ bottom: `${th.high}%` }}><span>{t("OFF")} {th.high}%</span></div>}
          {kind === "O" && th.low != null && <div className="big-mark low" style={{ bottom: `${th.low}%` }}><span>{t("ON")} {th.low}%</span></div>}
          {kind === "G" && th.gmin != null && <div className="big-mark low" style={{ bottom: `${th.gmin}%` }}><span>{t("MIN")} {th.gmin}%</span></div>}
        </div>
        <div className="tank-numbers">
          <div className="tank-pct">{level == null ? "—" : Math.round(level)}<small>%</small>
            {trend !== 0 && level != null && <span className={`trend ${trend > 0 ? "up" : "down"}`} title={trend > 0 ? t("Rising") : t("Falling")}>{trend > 0 ? "▲" : "▼"}</span>}
          </div>
          <div className="tank-height">
            <Icon name="ruler" size={15} />
            {height
              ? <span>{t("Tank height")} <strong>{cm(height)}</strong>{depth != null && <> · {t("water")} <strong>≈ {cm(depth)}</strong> {t("deep")}</>}</span>
              : <span className="muted">{t("Tank height not entered")}{tank?.calibrate === "measure" ? ` (${t("measured on the sensor")})` : ""}</span>}
          </div>
          <div className="tank-alerts">
            {sensor?.flags > 0 && <div className="warn small">{flagText(sensor.flags)}</div>}
            {stale && <div className="warn small">{t("No new reading for {time}. Check the sensor's power.", { time: span(ageS, t) })}</div>}
          </div>
          <div className="tank-meta">
            <span><Icon name="clock" size={14} /> {sensor ? ago(ageS, t) : t("no data")}</span>
            {sensor && <span><Bars rssi={sensor.rssi} down={sensor.down_rssi} /> {t("signal")}</span>}
            {sensor?.battery_mv > 0 && <Battery mv={sensor.battery_mv} />}
            {sensor && <span className="mono">{sensor.id}</span>}
          </div>
        </div>
      </div>
      {showMath && <LevelMath sensor={sensor} tank={tank} level={level} />}
    </section>
  );
}

const PRESS = { "MOTOR ON": "Turn ON", "MOTOR OFF": "Turn OFF", "MOTOR FILL": "Fill to full now", "MODE AUTO": "Back to auto", "FAULT RESET": "Clear fault" };

// What happened to the latest button press, step by step
function CommandTrack({ cmd, pressed, motor, seenAfterDone, online, everyS }) {
  const t = useT();
  if (!cmd && !pressed) return null;
  const sending = pressed && (!cmd || new Date(cmd.created_at).getTime() < pressed.at - 2000);
  const text = sending ? pressed.text : cmd.text;
  const step = sending ? 0 : cmd.status === "pending" ? 1 : cmd.status === "sent" ? 2 : 3;
  const failed = !sending && cmd.status === "failed";
  let outcome = null;
  if (!sending && cmd.status === "done" && seenAfterDone) {
    if (text === "MOTOR ON" || text === "MOTOR FILL") {
      outcome = motor.on ? { ok: true, t: t("The motor is running.") }
        : motor.start_wait_s > 0 ? { ok: true, t: t("Starting in {time} (the pump's rest time between starts).", { time: clock(motor.start_wait_s) }) }
        : { ok: false, t: t("The motor did not start: {why}.", { why: motor.last_event || motor.reason || t("a safety rule stopped it") }) };
    } else if (text === "MOTOR OFF") outcome = motor.on ? { ok: false, t: t("The motor is still running. Try again.") } : { ok: true, t: t("The motor is off. Automatic control is paused for 60 min.") };
    else if (text === "MODE AUTO") outcome = { ok: true, t: t("Automatic control is on again.") };
  }
  return (
    <div className={`cmd-track ${failed ? "bad" : outcome && !outcome.ok ? "bad" : step === 3 ? "ok" : ""}`}>
      <div className="cmd-track-title"><strong>{t(PRESS[text] || text)}</strong>{!sending && <small>{fmtTime(cmd.created_at)}</small>}</div>
      <ol className="cmd-steps">
        {["Sent", "Waiting for controller", "Received", failed ? "Refused" : "Done"].map((label, i) => (
          <li key={label} className={i < step || (i === step && step === 3) ? "done" : i === step ? "now" : ""}>{t(label)}</li>
        ))}
      </ol>
      <div className="small">
        {sending ? t("Sending to the server…")
          : cmd.status === "pending" ? (online ? t("The controller picks it up within about {n} s.", { n: everyS }) : t("The controller is offline. It picks this up as soon as it's back on Wi-Fi."))
          : cmd.status === "sent" ? t("The controller has it; waiting for its answer…")
          : failed ? `✗ ${cmd.result || t("Not done")}`
          : outcome ? <span className={outcome.ok ? "ok-text" : "warn-text"}>{outcome.ok ? "✓ " : "⚠ "}{outcome.t}</span>
          : `✓ ${cmd.result || t("Done")}. ${t("Checking the motor…")}`}
      </div>
    </div>
  );
}

const fwAtLeast = (v, min) => {
  const a = String(v || "0").split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

function LiveSite({ deviceId }) {
  const t = useT();
  const { user } = useAuth();
  const { data, error, reload, fetchedAt } = useLive(deviceId, 1500);
  const now = useNow(1000);
  const [pressed, setPressed] = useState(null);
  const [sendErr, setSendErr] = useState("");
  const [schedules] = useLoad(`/api/devices/${deviceId}/schedules`, 60000);
  const [usage] = useLoad(`/api/devices/${deviceId}/usage`, 60000);   // for the service banner and the "away" note
  const [show3d, setShow3d] = useState(false);
  const smart = useSmart(deviceId, data ? !!data.device?.status?.motor?.on : undefined);   // tank forecast
  const canControl = !(user.parent_id && user.can_control === false);   // a "view only" family login can look but not press

  if (!data) return <div className="card muted">{error || t("Connecting to your controller…")}</div>;

  const dev = data.device;
  const st = dev.status || {};
  const motor = st.motor || {};
  const th = st.thresholds || {};
  const sensors = st.sensors || [];
  const overhead = sensors.find((s) => s.type === "O");
  const ground = sensors.find((s) => s.type === "G");
  const others = sensors.filter((s) => s.type === "X");     // tanks the technician named; shown, never used for the motor
  const since = (now - fetchedAt) / 1000;                    // seconds since we last asked the server
  const seenAgo = data.seen_ago_s == null ? null : data.seen_ago_s + since;
  const sensorAge = (s) => (s && s.age_s >= 0 && seenAgo != null ? s.age_s + seenAgo : null);
  const tick = (secs) => (secs > 0 ? Math.max(0, secs - (data.seen_ago_s || 0) - since) : 0); // countdowns run on between reports
  const runFor = motor.on && motor.run_s ? motor.run_s + (data.seen_ago_s || 0) + since : null;
  const cmd = data.commands?.[0];
  const recentCmd = cmd && Date.now() - new Date(cmd.created_at).getTime() < 10 * 60000 ? cmd : null;
  const seenAfterDone = recentCmd?.done_at && dev.last_seen && new Date(dev.last_seen) > new Date(recentCmd.done_at);
  const next = nextSchedule(schedules);
  const tankFor = (s, type) => (data.tanks || []).find((t2) => s && t2.sensor_id === s.id) || (data.tanks || []).find((t2) => t2.tank_type === type);
  const canFill = fwAtLeast(dev.fw_version, "0.3.9");

  async function press(text) {
    setSendErr("");
    setPressed({ text, at: Date.now() });
    try {
      await api(`/api/devices/${deviceId}/commands`, { method: "POST", body: { text } });
      await reload();
    } catch (e) { setSendErr(e.message); setPressed(null); }
  }

  // the switch shows what you just asked for until the controller confirms it (up to 90 s), then the real motor state
  const wanted = pressed && /^MOTOR (ON|OFF)$/.test(pressed.text) && Date.now() - pressed.at < 90000 ? pressed.text === "MOTOR ON" : null;
  const switchOn = wanted !== null && wanted !== !!motor.on ? wanted : !!motor.on;

  const mode = motor.fault ? { cls: "fault", t: t("Fault"), d: motor.fault }
    : motor.on && motor.manual_left_s > 0 ? { cls: "manual", t: t("Manual run"), d: t("Stops by itself in {time}", { time: clock(tick(motor.manual_left_s)) }) }
    : motor.on && /SCHED/i.test(motor.reason || "") ? { cls: "sched", t: t("Scheduled run"), d: next?.running ? t("Until {time}", { time: next.s.off_time }) : "" }
    : motor.mode === "PAUSED" ? { cls: "paused", t: t("Auto paused"), d: motor.pause_left_s ? t("Auto resumes in {time}", { time: clock(tick(motor.pause_left_s)) }) : t("After a manual OFF") }
    : { cls: "auto", t: t("Automatic"), d: t("ON below {low}%, OFF at {high}%", { low: th.low ?? "—", high: th.high ?? "—" }) };

  return (
    <>
      <ServiceBanner usage={usage} />
      <div className={`live-strip ${dev.online ? "on" : "off"}`}>
        <span className="live-dot" />
        {dev.online
          ? <span><strong>{t("Live")}</strong> · {t("updated")} {ago(seenAgo, t)}{data.report_every_s < 30 ? ` · ${t("refreshing every few seconds")}` : ` · ${t("the controller reports every 30 s")}`}</span>
          : <span><strong>{t("Controller offline")}</strong> · {t("last heard")} {ago(seenAgo, t)}. {t("Showing the last known values; buttons wait until it's back on Wi-Fi.")}</span>}
        <span className="grow" />
        <span className="muted small">{dev.location || dev.device_id}</span>
      </div>

      <div className="tank-row">
        <TankCard title={t("Overhead tank")} kind="O" sensor={overhead} th={th} motorOn={!!motor.on} ageS={sensorAge(overhead)} tank={tankFor(overhead, "O")} />
        <TankCard title={t("Ground tank")} kind="G" sensor={ground} th={th} motorOn={!!motor.on} ageS={sensorAge(ground)} tank={tankFor(ground, "G")} />
        {others.map((o) => {
          const tank = (data.tanks || []).find((t2) => t2.sensor_id === o.id);
          return <TankCard key={o.id} title={tankName("X", tank?.label)} kind="X" sensor={o} th={th} motorOn={!!motor.on} ageS={sensorAge(o)} tank={tank} />;
        })}
      </div>

      <div className="owner-grid">
        <section className={`card motor-card ${motor.on ? "on" : ""}`}>
          <div className="motor-top">
            <div className="motor-fan"><span className="fan" /></div>
            <div>
              <div className="motor-state">{motor.on ? t("Motor running") : t("Motor off")}</div>
              <div className="muted small">{motor.on && runFor != null ? t("Running for {time}", { time: clock(runFor) }) : motor.on ? t("Running") : motor.last_event || motor.reason || t("Waiting for the next start")}</div>
              <div className={`ms-mode is-${motor.fault ? "fault" : mode.cls === "manual" || mode.cls === "paused" ? "manual" : "auto"}`}>
                <i />{motor.fault ? t("Fault") : mode.cls === "manual" || mode.cls === "paused" ? t("Manual mode") : t("Auto mode")}
              </div>
            </div>
            <button type="button" role="switch" aria-checked={switchOn} className={`ms-switch ${switchOn ? "is-on" : ""}`}
              onClick={() => press(switchOn ? "MOTOR OFF" : "MOTOR ON")} disabled={!canControl}
              title={switchOn ? t("Turn the motor OFF") : t("Turn the motor ON")}>
              <span className="ms-track"><span className="ms-knob" /></span>
              <span className="ms-text"><strong>{switchOn ? t("ON") : t("OFF")}</strong></span>
            </button>
          </div>
          <div className={`mode-chip ${mode.cls}`}><strong>{mode.t}</strong>{mode.d && <span>{mode.d}</span>}</div>
          <MeterLive status={st} motorOn={!!motor.on} />
          {motor.start_wait_s > 0 && !motor.on && <div className="mode-chip manual"><strong>{t("Starting soon")}</strong><span>{t("in {time} (rest time between starts)", { time: clock(tick(motor.start_wait_s)) })}</span></div>}
          {!canControl && <div className="muted small">{t("You can view the motor, but only the account owner can change it.")}</div>}
          <div className="motor-btns">
            <button className="ghost big" onClick={() => press("MODE AUTO")} disabled={!canControl}
              title={t("Go back to automatic control (cancels a manual ON or OFF)")}><Icon name="refresh" size={18} /> {t("Auto")}</button>
            {canFill && !motor.on && (
              <button className="ghost big fill-btn" onClick={() => press("MOTOR FILL")} disabled={!canControl}
                title={t("Runs the motor until the overhead tank is full (all safety stops still work).")}><Icon name="drop" size={18} /> {t("Fill to full now")}</button>
            )}
          </div>
          {sendErr && <div className="msg error">{sendErr}</div>}
          <CommandTrack cmd={recentCmd} pressed={pressed} motor={motor} seenAfterDone={seenAfterDone} online={dev.online} everyS={data.report_every_s} />
          <details className="safety">
            <summary className="small">{t("How the safety rules work")}</summary>
            <ul className="small muted">
              <li>{t("The motor always stops when the overhead tank reaches {n}%.", { n: th.high ?? "?" })}</li>
              <li>{t("It never runs when the ground tank is at or below {n}% (protects the pump from running dry).", { n: th.gmin ?? "?" })}</li>
              <li>{t("Turn ON runs for at most 20 minutes, then stops by itself.")}</li>
              <li>{t("Turn OFF pauses automatic control for 60 minutes. Press Auto to resume sooner.")}</li>
              <li>{t("Between two starts the pump rests for {n} minutes.", { n: th.minoff ?? 3 })}</li>
            </ul>
          </details>
        </section>

        <div className="stack">
          <section className="card next-card">
            <div className="card-head"><h2>{t("Schedule")}</h2><Link to="schedules" className="small">{t("Manage")} →</Link></div>
            {!schedules ? <div className="muted small">{t("Loading…")}</div> : !next ? (
              <div className="muted small">{t("No schedules.")} <Link to="schedules">{t("Add one")}</Link> {t("to run the motor at set times.")}</div>
            ) : (
              <div className="next-run">
                <Icon name="clock" size={26} />
                <div>
                  <div className="next-big">{next.running ? t("Running until {time}", { time: next.s.off_time }) : t("Next ON at {time}", { time: next.s.on_time })}</div>
                  <div className="muted small">{next.running ? t("{time} left", { time: dur(next.inMin, t) }) : t("in {time} · runs {run}", { time: dur(next.inMin, t), run: dur(durationMin(next.s.on_time, next.s.off_time), t) })}{schedules.length > 1 ? ` · ${schedules.length} ${t("schedules")}` : ""}</div>
                </div>
              </div>
            )}
            {usage?.away_until && <div className="sync waiting">{t("Schedules are paused while you're away.")}</div>}
            {data.schedule_sync?.state === "waiting" && <div className="sync waiting">⏳ {t("Your latest schedule change is waiting for the controller.")}</div>}
            {data.schedule_sync?.state === "failed" && <div className="sync bad">✗ {t("The controller refused a schedule: {why}", { why: data.schedule_sync.text })}</div>}
          </section>
          <section className="card">
            <h2>{t("Today")}</h2>
            <div className="today">
              <div><strong>{dur(Math.round(data.today?.minutes || 0), t)}</strong><small>{t("motor run time")}</small></div>
              <div><strong>{data.today?.starts ?? "—"}</strong><small>{t("starts")}</small></div>
            </div>
            {data.last_events?.length > 0 && (
              <ul className="mini-events">
                {data.last_events.map((e, i) => (
                  <li key={`${e.ts}-${i}`}><span className={`dot ${e.motor_on ? "on" : "off"}`}>{e.motor_on ? t("ON") : t("OFF")}</span>
                    <span className="muted small">{new Date(e.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{e.reason ? ` · ${e.reason}` : ""}</span></li>
                ))}
              </ul>
            )}
          </section>
          <ForecastCard smart={smart} deviceId={deviceId} fw={dev.fw_version} canControl={canControl} />
        </div>
      </div>

      <section className="card scene-card">
        <div className="card-head">
          <h2>{t("3D view")}</h2>
          <button className="small-btn" onClick={() => setShow3d(!show3d)}>{show3d ? t("Hide") : t("Show")}</button>
        </div>
        {show3d && (
          <Safe3D fallback={<div className="muted small">{t("3D isn't available in this browser.")}</div>}>
            <SiteScene overhead={overhead?.level} ground={ground?.level} motorOn={!!motor.on} low={th.low} high={th.high} gmin={th.gmin} />
          </Safe3D>
        )}
      </section>
    </>
  );
}
