// Technician / supporter: what the app needs to know about the site to show litres, electricity cost and
// service reminders (motor power, tariff, tank sizes, service interval, position), plus "Serviced today" and the
// printable installation record.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { Msg, fmtTime, useLoad } from "../common.jsx";
import Icon from "../Icon.jsx";

const val = (v) => (v == null ? "" : String(v));
const validPos = (lat, lon) => lat !== "" && lon !== "" && Number.isFinite(+lat) && Number.isFinite(+lon) && Math.abs(+lat) <= 90 && Math.abs(+lon) <= 180;

export default function SiteSettings({ dev, sensors, reload }) {
  const { user } = useAuth();
  const [usage, reloadUsage] = useLoad(`/api/devices/${dev.device_id}/usage`);
  const s = dev.settings || {};
  const overhead = sensors.filter((x) => x.tank_type === "O");
  const [f, setF] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [geo, setGeo] = useState({ state: "idle", text: "" });     // address at the latitude / longitude
  const [locating, setLocating] = useState(false);
  const editing = useRef(false);                                    // the technician has typed something not saved yet

  // What is saved on the server. The page re-reads the controller every few seconds; the form is only refilled
  // when these saved values really change, never on every refresh (that used to wipe what was being typed).
  const saved = JSON.stringify([dev.device_id, s.motor_hp ?? null, s.tariff ?? null, s.service_months ?? null, s.service_hours ?? null,
    s.lat ?? null, s.lon ?? null, s.place ?? null, overhead.map((x) => [x.device_id, (x.settings || {}).capacity_l ?? null])]);
  const lastDevice = useRef(dev.device_id);

  useEffect(() => {
    if (lastDevice.current !== dev.device_id) { lastDevice.current = dev.device_id; editing.current = false; }
    if (editing.current) return;
    setF({
      motor_hp: val(s.motor_hp), tariff: val(s.tariff), service_months: val(s.service_months), service_hours: val(s.service_hours),
      lat: val(s.lat), lon: val(s.lon),
      caps: Object.fromEntries(overhead.map((x) => [x.device_id, val((x.settings || {}).capacity_l)])),
    });
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => { editing.current = true; setF((cur) => ({ ...cur, [k]: e.target.value })); };
  const num = (v) => (v === "" || v == null ? null : Number(v));

  // Look up the street address whenever the latitude / longitude are complete (and a moment after typing stops)
  useEffect(() => {
    if (!validPos(f.lat ?? "", f.lon ?? "")) { setGeo({ state: "idle", text: "" }); return undefined; }
    if (s.place && Number(s.lat) === Number(f.lat) && Number(s.lon) === Number(f.lon)) { setGeo({ state: "ok", text: s.place }); return undefined; }
    let live = true;
    setGeo({ state: "loading", text: "" });
    const t = setTimeout(async () => {
      try {
        const r = await api(`/api/geo/reverse?lat=${encodeURIComponent(f.lat)}&lon=${encodeURIComponent(f.lon)}`);
        if (live) setGeo(r.found ? { state: "ok", text: r.place } : { state: "none", text: "" });
      } catch { if (live) setGeo({ state: "none", text: "" }); }
    }, 700);
    return () => { live = false; clearTimeout(t); };
  }, [f.lat, f.lon, s.lat, s.lon, s.place]);

  async function save(e) {
    e.preventDefault();
    if ((f.lat || f.lon) && !validPos(f.lat ?? "", f.lon ?? "")) {
      return setMsg({ ok: false, text: "Latitude must be between -90 and 90 and longitude between -180 and 180. Fill both or leave both empty." });
    }
    setBusy(true); setMsg(null);
    try {
      await api(`/api/devices/${dev.device_id}/site`, { method: "PATCH", body: {
        motor_hp: num(f.motor_hp), tariff: num(f.tariff), service_months: num(f.service_months), service_hours: num(f.service_hours),
        lat: num(f.lat), lon: num(f.lon), place: geo.state === "ok" ? geo.text : "",
        capacities: Object.fromEntries(Object.entries(f.caps || {}).map(([id, v]) => [id, num(v) || 0])),
      } });
      editing.current = false;
      setMsg({ ok: true, text: "Saved. The owner now sees litres and electricity." });
      await reload?.(); await reloadUsage();
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  async function serviced() {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/devices/${dev.device_id}/serviced`, { method: "POST" });
      setMsg({ ok: true, text: "Marked as serviced today." });
      await reload?.(); await reloadUsage();
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  function here() {
    if (!navigator.geolocation) return setMsg({ ok: false, text: "This browser can't tell where you are." });
    setMsg(null); setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { editing.current = true; setLocating(false); setF((cur) => ({ ...cur, lat: p.coords.latitude.toFixed(6), lon: p.coords.longitude.toFixed(6) })); },
      () => { setLocating(false); setMsg({ ok: false, text: "Location is blocked or unavailable. Allow it for this site and try again." }); },
      { enableHighAccuracy: true, timeout: 20000 });
  }

  const sv = usage?.service;
  const havePos = validPos(f.lat ?? "", f.lon ?? "");
  return (
    <section className="card site-card">
      <div className="card-head">
        <h2><Icon name="gauge" size={18} /> Site details, usage and service</h2>
        <Link className="btn ghost" to={`/${user.role}/record/${dev.device_id}`}><Icon name="save" size={16} /> Installation record</Link>
      </div>
      <p className="muted small">These numbers let the owner see litres filled, electricity used and service reminders. All shown as estimates.</p>
      <form onSubmit={save}>
        <div className="grid-form">
          <label>Motor power (HP)<input type="number" min="0" step="0.25" value={f.motor_hp ?? ""} onChange={set("motor_hp")} placeholder="e.g. 1" /></label>
          <label>Electricity rate (₹ per unit)<input type="number" min="0" step="0.1" value={f.tariff ?? ""} onChange={set("tariff")} placeholder="e.g. 7" /></label>
          {overhead.map((x) => (
            <label key={x.device_id}>Overhead tank size (litres) <span className="mono muted small">{x.device_id}</span>
              <input type="number" min="0" step="50" value={f.caps?.[x.device_id] ?? ""}
                onChange={(e) => { editing.current = true; const v = e.target.value; setF((cur) => ({ ...cur, caps: { ...cur.caps, [x.device_id]: v } })); }} placeholder="e.g. 1000" />
            </label>
          ))}
          {!overhead.length && <div className="muted small">No overhead tank sensor linked yet, so litres can't be worked out.</div>}
          <label>Service every (months)<input type="number" min="1" max="60" value={f.service_months ?? ""} onChange={set("service_months")} placeholder="6" /></label>
          <label>or after (motor hours)<input type="number" min="10" value={f.service_hours ?? ""} onChange={set("service_hours")} placeholder="500" /></label>
        </div>

        <div className="site-position">
          <div className="site-position-head"><strong><Icon name="target" size={16} /> Site position</strong>
            <button type="button" className="ghost" onClick={here} disabled={locating}>{locating ? "Finding you…" : "Use my current location"}</button>
          </div>
          <div className="grid-form">
            <label>Latitude<input inputMode="decimal" value={f.lat ?? ""} onChange={set("lat")} placeholder="15.349955" /></label>
            <label>Longitude<input inputMode="decimal" value={f.lon ?? ""} onChange={set("lon")} placeholder="75.138290" /></label>
          </div>
          {havePos && (
            <div className={`place-box ${geo.state}`} aria-live="polite">
              {geo.state === "loading" && <span>Finding the address…</span>}
              {geo.state === "ok" && <><span className="place-label">Address at this position</span><strong>{geo.text}</strong></>}
              {geo.state === "none" && <span>No street address found for this position (it may be open land, or the lookup service is unreachable). The position still saves.</span>}
              <a href={`https://www.google.com/maps?q=${f.lat},${f.lon}`} target="_blank" rel="noreferrer">Open in Google Maps ↗</a>
            </div>
          )}
        </div>

        <div className="row wrap"><button type="submit" disabled={busy}>Save</button></div>
      </form>
      {sv && (
        <div className={`sync ${sv.due ? "bad" : "ok"} service-line`}>
          {sv.due ? <>⚠ Service due. {sv.why}</> : <>✓ Service OK: {sv.hours_since} motor hours and {sv.months_since} months since {sv.serviced ? "the last service" : "installation"} ({fmtTime(sv.last)}).</>}
        </div>
      )}
      <div className="row wrap"><button type="button" className="ghost" onClick={serviced} disabled={busy}><Icon name="wrench" size={16} /> Serviced today</button></div>
      <Msg msg={msg} />
    </section>
  );
}
