// Owner dashboard extras: water filled and electricity (estimates), holiday mode, and the service reminder.
import { useState } from "react";
import { api } from "../../api.js";
import { Msg } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { useT } from "../../i18n/index.js";

const PERIODS = [["today", "Today"], ["week", "7 days"], ["month", "This month"]];

function hm(min, t) {
  const m = Math.round(min || 0);
  return m >= 60 ? `${Math.floor(m / 60)} ${t("h")} ${m % 60} ${t("min")}` : `${m} ${t("min")}`;
}

// Litres filled, motor hours and electricity for today / 7 days / this month. All estimates.
export function UsageCard({ usage }) {
  const t = useT();
  const [period, setPeriod] = useState("today");
  if (!usage) return null;
  const p = usage.periods[period];
  const needTank = p.litres == null && p.rise_pct > 0;
  const needMotor = p.units == null;
  return (
    <section className="card usage-card">
      <div className="card-head">
        <h2><Icon name="drop" size={18} /> {t("Water and electricity")}</h2>
        <div className="seg">
          {PERIODS.map(([k, label]) => <button key={k} className={period === k ? "active" : ""} onClick={() => setPeriod(k)}>{t(label)}</button>)}
        </div>
      </div>
      <div className="usage-grid">
        <div><strong>{p.litres != null ? p.litres.toLocaleString() : "—"}<small> L</small></strong><span>{t("water filled")}</span></div>
        <div><strong>{hm(p.minutes, t)}</strong><span>{t("motor ran")} · {p.starts} {t("starts")}</span></div>
        <div><strong>{p.units != null ? p.units : "—"}<small> {t("units")}</small></strong><span>{p.cost != null ? `${t("about")} ₹${Math.round(p.cost).toLocaleString()}` : t("electricity")}</span></div>
      </div>
      {(needTank || needMotor) && (
        <p className="muted small usage-hint">
          {needTank && <>{t("The overhead tank rose {n}% while the motor ran. Ask your technician to enter the tank size to see litres.", { n: Math.round(p.rise_pct) })} </>}
          {needMotor && t("Ask your technician to enter the motor power (HP) and your electricity rate to see units and cost.")}
        </p>
      )}
      <p className="muted small">{p.measured?.units || p.measured?.litres
        ? `${p.measured.units ? t("Electricity measured by the energy meter.") : ""} ${p.measured.litres ? t("Water measured by the flow meter.") : ""}`.trim()
        : t("These are estimates from the tank level and the motor's run time.")}</p>
    </section>
  );
}

// Holiday mode: schedules are taken off the controller until the owner is back
export function AwayCard({ deviceId, usage, canControl, reload }) {
  const t = useT();
  const [days, setDays] = useState(3);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!usage) return null;
  const until = usage.away_until ? new Date(usage.away_until) : null;

  async function run(fn) {
    setBusy(true); setMsg(null);
    try { await fn(); await reload(); } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }
  return (
    <section className="card away-card">
      <div className="card-head"><h2><Icon name="clock" size={18} /> {t("Going away?")}</h2></div>
      {until ? (
        <>
          <div className="sync ok">{t("Schedules are paused until {date}.", { date: until.toLocaleDateString([], { day: "numeric", month: "short" }) })}</div>
          <button className="ghost" disabled={busy || !canControl} onClick={() => run(() => api(`/api/devices/${deviceId}/away`, { method: "DELETE" }))}>{t("I'm back, turn schedules on")}</button>
        </>
      ) : (
        <>
          <p className="muted small">{t("Pause your schedules while you're on holiday. They are saved and come back by themselves.")}</p>
          <div className="row wrap">
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} disabled={!canControl}>
              {[1, 2, 3, 5, 7, 10, 14, 21, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? t("day") : t("days")}</option>)}
            </select>
            <button disabled={busy || !canControl} onClick={() => run(() => api(`/api/devices/${deviceId}/away`, { method: "POST", body: { days } }))}>{t("Pause schedules")}</button>
          </div>
        </>
      )}
      <Msg msg={msg} />
    </section>
  );
}

export function ServiceBanner({ usage }) {
  const t = useT();
  if (!usage?.service?.due) return null;
  return (
    <div className="alert-banner" role="alert">
      <Icon name="wrench" size={20} />
      <span><span className="alert-line"><strong>{t("Service due")}</strong><small>{usage.service.why} {t("Ask your technician to visit.")}</small></span></span>
    </div>
  );
}
