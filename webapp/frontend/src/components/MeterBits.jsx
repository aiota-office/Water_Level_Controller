// The optional energy meter (PZEM-004T: volts, amps, watts, units) and flow meter on a motor controller (firmware 0.3.14+):
// live values for the dashboards, and the technician's settings (sent to the controller as SET commands).
import { useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n/index.js";
import { Msg, attempt } from "./common.jsx";
import Icon from "./Icon.jsx";

const fwAtLeast = (v, min) => {
  const a = String(v || "0").split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

// One line under the motor: "231 V · 3.1 A · 690 W" and "Pumping 18 L/min", or a voltage warning
export function MeterLive({ status, motorOn }) {
  const t = useT();
  const m = status?.meter;
  const f = status?.flow;
  if (!m && !f) return null;
  return (
    <div className="mt-live">
      {m?.volt_bad && <div className="mt-warn"><Icon name="alert" size={16} /> {t("Mains voltage out of range ({v} V): the motor is kept off until it is normal.", { v: m.v != null ? Math.round(m.v) : "?" })}</div>}
      {m && (m.ok ? (
        <span className="mt-chips">
          <span title={t("Mains voltage")}><Icon name="bolt" size={14} /> {Math.round(m.v)} V</span>
          {motorOn && <span title={t("Motor current")}>{m.a.toFixed(1)} A</span>}
          {motorOn && <span title={t("Power")}>{Math.round(m.w)} W</span>}
        </span>
      ) : <span className="muted small">{t("Energy meter not answering")}</span>)}
      {f && motorOn && f.lpm != null && <span className="mt-chips"><span title={t("Flow")}><Icon name="drop" size={14} /> {t("Pumping {n} L/min", { n: f.lpm.toFixed(1) })}</span></span>}
    </div>
  );
}

// Staff: switch the meters on and set the protection limits (they go to the controller as commands)
export function MeterSettings({ dev, reload }) {
  const th = dev.status?.thresholds || {};
  const m = dev.status?.meter;
  const fl = dev.status?.flow;
  const [f, setF] = useState({ vmin: th.vmin || "", vmax: th.vmax || "", amax: th.amax || "", dryamps: th.dryamps || "", flowk: 450 });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const ok = fwAtLeast(dev.fw_version, "0.3.14");
  const send = async (lines, done) => {
    setBusy(true);
    for (const text of lines) {
      const r = await attempt(() => api(`/api/devices/${dev.device_id}/commands`, { method: "POST", body: { text } }), "", setMsg);
      if (!r) { setBusy(false); return; }
    }
    setMsg({ ok: true, text: done });
    setBusy(false);
    reload?.();
  };
  const num = (v) => (v === "" || v == null ? 0 : Number(v));
  return (
    <section className="card mt-card">
      <div className="card-head">
        <h2><Icon name="bolt" size={18} /> Energy and flow meters</h2>
        <span className="muted small">Optional parts (firmware 0.3.14+)</span>
      </div>
      {!ok ? <p className="muted small">This controller runs {dev.fw_version || "?"}. Update it to 0.3.14 or newer to use a PZEM-004T energy meter or a flow meter.</p> : (
        <>
          <div className="mt-now">
            <div><small>Energy meter</small><strong>{!m ? "Off" : m.ok ? `${Math.round(m.v)} V · ${m.a.toFixed(2)} A · ${Math.round(m.w)} W` : "On, not answering"}</strong>
              {m?.ok && <span className="muted small">{m.kwh?.toFixed(2)} kWh · {m.hz?.toFixed(1)} Hz · PF {m.pf?.toFixed(2)}</span>}</div>
            <div><small>Flow meter</small><strong>{!fl ? "Off" : `${(fl.lpm ?? 0).toFixed(1)} L/min`}</strong>{fl && <span className="muted small">{Math.round(fl.litres ?? 0)} L since the controller started</span>}</div>
          </div>
          <div className="row wrap">
            <button type="button" className="ghost" disabled={busy} onClick={() => send([`SET METER ${m ? "OFF" : "ON"}`], m ? "Energy meter turned off" : "Energy meter turned on")}>{m ? "Turn the energy meter off" : "Turn the energy meter on"}</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => send([`SET FLOW ${fl ? "OFF" : "ON"}`], fl ? "Flow meter turned off" : "Flow meter turned on")}>{fl ? "Turn the flow meter off" : "Turn the flow meter on"}</button>
          </div>
          <form className="grid-form" onSubmit={(e) => {
            e.preventDefault();
            send([`SET VMIN ${num(f.vmin)}`, `SET VMAX ${num(f.vmax)}`, `SET AMAX ${num(f.amax)}`, `SET DRYAMPS ${num(f.dryamps)}`, ...(fl ? [`SET FLOWK ${num(f.flowk) || 450}`] : [])],
              "Limits sent to the controller");
          }}>
            <label>Lowest voltage (V)<input type="number" min="0" max="240" step="1" value={f.vmin} onChange={(e) => setF({ ...f, vmin: e.target.value })} placeholder="e.g. 180 (empty = no limit)" /></label>
            <label>Highest voltage (V)<input type="number" min="0" max="300" step="1" value={f.vmax} onChange={(e) => setF({ ...f, vmax: e.target.value })} placeholder="e.g. 260" /></label>
            <label>Overload above (A)<input type="number" min="0" max="100" step="0.1" value={f.amax} onChange={(e) => setF({ ...f, amax: e.target.value })} placeholder="e.g. 6.5" /></label>
            <label>Dry run below (A)<input type="number" min="0" max="50" step="0.1" value={f.dryamps} onChange={(e) => setF({ ...f, dryamps: e.target.value })} placeholder="a little under the normal running current" /></label>
            {fl && <label>Flow meter pulses per litre<input type="number" min="1" max="10000" step="1" value={f.flowk} onChange={(e) => setF({ ...f, flowk: e.target.value })} /></label>}
            <div className="span2 muted small">The motor stays off while the voltage is outside the range, and stops with a fault on an overload or when it runs dry (less current than a pump moving water). Measure the normal running current first: run the motor and read the amps above. Empty or 0 turns a limit off.</div>
            <div><button type="submit" disabled={busy || !m}>Send limits</button></div>
          </form>
        </>
      )}
      <Msg msg={msg} />
    </section>
  );
}
