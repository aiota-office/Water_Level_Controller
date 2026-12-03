// Tank forecast, the household's water-use pattern and the pump health score (from /devices/{id}/forecast).
// Used on the owner's pages and on the site page of the staff logins. Everything here is an estimate.
import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n/index.js";
import { useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";

// One request for all three cards; reloads when the motor starts or stops.
export function useSmart(deviceId, motorOn) {
  const [data, reload, error] = useLoad(deviceId ? `/api/devices/${deviceId}/forecast` : null, 60000);
  useEffect(() => { if (motorOn !== undefined) reload(); }, [motorOn]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, reload, error };
}

const fwAtLeast = (v, min) => {
  const a = String(v || "0").split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

function when(iso, t) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return time;
  if (d.toDateString() === tomorrow.toDateString()) return t("tomorrow {time}", { time });
  return d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
}

function hoursText(h, t) {
  if (h == null) return "";
  if (h < 1) return t("{n} min", { n: Math.max(1, Math.round(h * 60)) });
  if (h < 10) return t("{n} h", { n: Math.round(h * 2) / 2 });
  return t("{n} h", { n: Math.round(h) });
}

const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric" });

// "The motor will start by itself around 7:40 pm", "Full in about 12 min", "Runs out around 9 pm" ...
export function ForecastCard({ smart, deviceId, fw, canControl = false }) {
  const t = useT();
  const f = smart?.data?.forecast;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!f) return null;
  const minsTo = (iso) => (new Date(iso).getTime() - Date.now()) / 3600000;
  let tone = "", big, sub;
  if (f.level == null || f.state === "unknown") {
    big = t("Learning how your home uses water");
    sub = f.why ? t(f.why) : t("The forecast appears after a few hours of readings.");
  } else if (f.state === "filling") {
    big = f.full_at ? t("Full in about {time}", { time: hoursText(minsTo(f.full_at), t) }) : t("Filling now");
    sub = f.full_at ? t("around {time}, at {n}%", { time: when(f.full_at, t), n: Math.round(f.high) }) : "";
  } else if (f.auto_start && f.low_at) {
    big = t("Lasts about {time}", { time: hoursText(f.lasts_h, t) });
    sub = t("The motor will start by itself around {time}, when the tank reaches {n}%.", { time: when(f.low_at, t), n: Math.round(f.low) });
  } else if (f.empty_at) {
    tone = "fc-warn";
    big = t("Runs out around {time}", { time: when(f.empty_at, t) });
    sub = `${t(f.why_no_auto || "The motor can't start by itself now.")} ${t("Water lasts about {time}.", { time: hoursText(f.lasts_h, t) })}`;
  } else if (f.low_at) {
    tone = "fc-warn";
    big = t("Reaches {n}% around {time}", { n: Math.round(f.low), time: when(f.low_at, t) });
    sub = t(f.why_no_auto || "");
  } else {
    big = t("Lasts more than a day");
    sub = t("Very little water is being used right now.");
  }
  const canSmart = canControl && fwAtLeast(fw, "0.3.9");
  async function toggle(on) {
    setBusy(true); setErr("");
    try { await api(`/api/devices/${deviceId}/smart-fill`, { method: "PUT", body: { on } }); await smart.reload(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <section className={`card fc-card ${tone}`}>
      <div className="card-head">
        <h2><Icon name="clock" size={18} /> {t("Coming up")}</h2>
        {f.confidence !== "none" && <span className={`sm-tag sm-${f.confidence}`} title={t("Learned from {n} days of readings", { n: f.history_days })}>
          {f.confidence === "high" ? t("Sure") : f.confidence === "medium" ? t("Fairly sure") : t("Rough guess")}</span>}
      </div>
      <div className="fc-big">{big}</div>
      {sub && <div className="muted small">{sub}</div>}
      {f.litres_left != null && f.state !== "unknown" && (
        <div className="fc-facts">
          <span><strong>{f.litres_left.toLocaleString()} L</strong> {t("in the tank")}</span>
          {f.rate_pct_h > 0 && f.capacity_l && f.state !== "filling" && <span><strong>{Math.round(f.rate_pct_h / 100 * f.capacity_l)} L</strong> {t("used per hour now")}</span>}
        </div>
      )}
      {f.profile && <UsePattern profile={f.profile} busiest={f.busiest_hour} compact />}
      {canControl && (
        <div className="fc-smart">
          <label className="fc-switch">
            <input type="checkbox" checked={!!f.smart_fill?.on} disabled={busy || !canSmart} onChange={(e) => toggle(e.target.checked)} />
            <span />
            <b>{t("Smart fill")}</b>
          </label>
          <span className="muted small">
            {!canSmart ? t("Needs a controller update (0.3.9 or newer). Ask your technician.")
              : f.busiest_hour != null ? t("Fills the tank before your busiest hour ({time}) if it would run low then.", { time: hourLabel(f.busiest_hour) })
                : t("Fills the tank before your busiest hour if it would run low then.")}
            {f.smart_fill?.last && ` ${t("Last time: {time}.", { time: new Date(f.smart_fill.last).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) })}`}
          </span>
        </div>
      )}
      {err && <div className="msg error">{err}</div>}
    </section>
  );
}

// 24 bars: how much water this home uses at each hour of the day. The busiest hour and the current hour stand out.
export function UsePattern({ profile, busiest, compact = false, capacity }) {
  const t = useT();
  if (!profile) return null;
  const max = Math.max(0.1, ...profile);
  const nowH = new Date().getHours();
  return (
    <div className={`fc-pattern ${compact ? "compact" : ""}`}>
      {!compact && <div className="muted small">{t("Water used at each hour of the day (average of the last two weeks).")}</div>}
      <div className="fc-bars" role="img" aria-label={t("Water use by hour")}>
        {profile.map((v, h) => (
          <span key={h} className={`${h === busiest ? "busy" : ""} ${h === nowH ? "now" : ""}`} style={{ height: `${Math.max(4, (v / max) * 100)}%` }}
            title={`${hourLabel(h)}: ${capacity ? `${Math.round(v / 100 * capacity)} L` : `${v}%`} ${t("per hour")}`} />
        ))}
      </div>
      <div className="fc-axis"><span>{hourLabel(0)}</span><span>{hourLabel(6)}</span><span>{hourLabel(12)}</span><span>{hourLabel(18)}</span><span>{hourLabel(23)}</span></div>
      {busiest != null && <div className="muted small">{t("Busiest hour: {time}", { time: hourLabel(busiest) })}{compact ? "" : ` · ${t("now")}: ${hourLabel(nowH)}`}</div>}
    </div>
  );
}

const STATUS = {
  good: ["Good", "sm-ok"], watch: ["Keep an eye on it", "sm-warn"], check: ["Needs a check", "sm-bad"], learning: ["Learning", "sm-off"],
};

// The pump health score: how fast the pump fills the tank now, compared with when it was new or last serviced.
export function PumpHealthCard({ smart }) {
  const t = useT();
  const p = smart?.data?.pump;
  if (!p) return null;
  const [label, cls] = STATUS[p.status] || STATUS.learning;
  const weeks = (p.weekly || []).filter((w) => w.rate != null);
  const max = Math.max(...weeks.map((w) => w.rate), p.baseline || 0, 0.01);
  const deg = p.score != null ? (p.score / 100) * 360 : 0;
  return (
    <section className="card ph-card">
      <div className="card-head">
        <h2><Icon name="gauge" size={18} /> {t("Pump health")}</h2>
        <span className={`sm-tag ${cls}`}>{t(label)}</span>
      </div>
      <div className="ph-top">
        <div className={`ph-ring ${cls}`} style={{ "--deg": `${deg}deg` }}>
          <div><strong>{p.score ?? "—"}</strong><small>/100</small></div>
        </div>
        <div className="ph-nums">
          {p.score != null ? (
            <>
              <div><small>{t("Fills now")}</small><strong>{p.current} {p.unit}</strong></div>
              <div><small>{t("When it was new / serviced")}</small><strong>{p.baseline} {p.unit}</strong></div>
            </>
          ) : <div className="muted small">{t(p.why || "Learning: the score appears after about 6 motor runs of 4 minutes or more.")}</div>}
          <div className="muted small">{t("{n} runs measured", { n: p.runs })}{p.dry_runs_30d ? ` · ${t("{n} runs without water in 30 days", { n: p.dry_runs_30d })}` : ""}</div>
        </div>
      </div>
      {weeks.length > 1 && (
        <div className="ph-weeks">
          <div className="muted small">{t("Filling speed, week by week")}</div>
          <div className="ph-bars">
            {(p.weekly || []).map((w) => (
              <span key={w.week_end} title={w.rate != null ? `${w.rate} ${p.unit} · ${w.runs} ${t("runs")}` : t("no runs")}
                style={{ height: w.rate != null ? `${Math.max(6, (w.rate / max) * 100)}%` : "3%" }} className={w.rate == null ? "ph-none" : ""} />
            ))}
            {p.baseline && <i style={{ bottom: `${(p.baseline / max) * 100}%` }} title={t("When it was new / serviced")} />}
          </div>
        </div>
      )}
      {p.tips?.length > 0 && <ul className="ph-tips small">{p.tips.map((x) => <li key={x}>{t(x)}</li>)}</ul>}
      <p className="muted small">{t("Measured from how fast the overhead tank rises while the motor runs. Water used during a run makes it look a little slower.")}</p>
    </section>
  );
}

// The hour-by-hour pattern on its own card (owner's Analytics page)
export function UsePatternCard({ smart }) {
  const t = useT();
  const f = smart?.data?.forecast;
  if (!f) return null;
  return (
    <section className="card fc-card">
      <h2><Icon name="chart" size={18} /> {t("When your home uses water")}</h2>
      {f.profile ? <UsePattern profile={f.profile} busiest={f.busiest_hour} capacity={f.capacity_l} />
        : <div className="muted small">{t("Learning how your home uses water")}… {t("The pattern appears after a few hours of readings.")}</div>}
    </section>
  );
}
