import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import ConfirmButton from "./ConfirmButton.jsx";
import { Pager, usePaged } from "./Pager.jsx";

// Load data from the API, optionally refreshing every `everyMs`.
export function useLoad(path, everyMs = 0) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    if (!path) return Promise.resolve();
    return api(path).then((d) => { setData(d); setError(""); }).catch((e) => setError(e.message));
  }, [path]);
  useEffect(() => {
    reload();
    if (!everyMs) return undefined;
    const t = setInterval(reload, everyMs);
    return () => clearInterval(t);
  }, [reload, everyMs]);
  return [data, reload, error];
}

export function Msg({ msg }) {
  if (!msg) return null;
  return <div className={`msg ${msg.ok ? "ok" : "error"}`}>{msg.text}</div>;
}

// Run an API call and turn the result into a Msg
export async function attempt(fn, okText, setMsg) {
  try {
    const r = await fn();
    setMsg({ ok: true, text: okText });
    return r;
  } catch (e) {
    setMsg({ ok: false, text: e.message });
    return undefined;
  }
}

// Numbers count up to their value (and glide when it changes) instead of jumping
export function useCountUp(target, ms = 900) {
  const [v, setV] = useState(typeof target === "number" ? 0 : target);
  const from = useRef(0);
  useEffect(() => {
    if (typeof target !== "number") { setV(target); return undefined; }
    const start = performance.now(), a = from.current;
    let raf;
    const tick = (now) => {
      const k = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = target; };
  }, [target, ms]);
  if (typeof target !== "number") return target;
  return Number.isInteger(target) ? Math.round(v) : Math.round(v * 10) / 10;
}

function TileValue({ value }) {
  return <>{useCountUp(value)}</>;
}

// Becomes true one frame after mounting, so CSS transitions can grow things in from zero
export function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setM(true)); return () => cancelAnimationFrame(r); }, []);
  return m;
}

export function Tiles({ items }) {
  return (
    <div className="tiles">
      {items.map((t, i) => (
        <div className={`tile ${t.accent ? "tile-accent" : ""}`} key={t.label} style={{ animationDelay: `${i * 70}ms` }}>
          {t.icon && <div className="tile-icon">{t.icon}</div>}
          <div className="tile-value"><TileValue value={t.value} /></div>
          <div className="tile-label">{t.label}</div>
          {t.sub && <div className="tile-sub">{t.sub}</div>}
        </div>
      ))}
    </div>
  );
}

// "Live" badge with a pulsing dot and how long ago the numbers refreshed
export function LiveBadge({ at }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const secs = at ? Math.max(0, Math.round((Date.now() - at) / 1000)) : null;
  return <span className="live-badge"><i />Live{secs != null && <small> · updated {secs < 2 ? "just now" : `${secs}s ago`}</small>}</span>;
}

// Online = reporting to this web app over Wi-Fi. "Live over USB" = read over the cable in the last 10 min
// (the board works, but nobody can reach it remotely until it reports over Wi-Fi).
export function Online({ on, usbAt, rejected }) {
  if (!on && rejected) {
    return <span className="dot off" title="This controller is reaching the web app, but with a server key the web app doesn't accept. Open Configure → Wi-Fi & web link and press Repair link (USB cable needed).">Key refused</span>;
  }
  const usbAgo = usbAt ? (Date.now() - Date.parse(usbAt)) / 1000 : Infinity;
  if (!on && usbAgo < 600) {
    return <span className="dot usb" title={`Read over USB ${fmtTime(usbAt)}. It shows Online once it reports over Wi-Fi.`}>Live over USB</span>;
  }
  return <span className={`dot ${on ? "on" : "off"}`}>{on ? "Online" : "Offline"}</span>;
}

const FLAG_TEXT = ["sensor error", "overflow", "not calibrated"];
export function flagText(flags) {
  return FLAG_TEXT.filter((_, i) => flags & (1 << i)).join(", ");
}

// 2D tank: used where 3D cannot run (WebGL off) and in small lists
export function TankGauge({ label, sensor, low, high }) {
  const level = sensor ? Math.max(0, Math.min(100, sensor.level)) : null;
  return (
    <div className="tank-box">
      <div className="tank" role="img" aria-label={`${label} ${level ?? "no data"} percent`}>
        {level !== null && <div className="water" style={{ height: `${level}%` }} />}
        {high != null && <div className="mark high" style={{ bottom: `${high}%` }}><span>HIGH {high}%</span></div>}
        {low != null && <div className="mark low" style={{ bottom: `${low}%` }}><span>LOW {low}%</span></div>}
        <div className="tank-value">{level === null ? "—" : `${level.toFixed(0)}%`}</div>
      </div>
      <div className="tank-label">{label}</div>
      {sensor && sensor.flags > 0 && <div className="warn">{flagText(sensor.flags)}</div>}
      {!sensor && <div className="muted small">No sensor data</div>}
    </div>
  );
}

// Simple level-over-time line (0–100 %)
export function LevelChart({ readings, tank, long = false }) {
  const pts = (readings || []).filter((r) => r.tank_type === tank);
  if (pts.length < 2) return <div className="muted small">Not enough readings yet for a chart.</div>;
  const t0 = new Date(pts[0].ts).getTime();
  const t1 = new Date(pts[pts.length - 1].ts).getTime();
  const W = 600, H = 140;
  const x = (r) => ((new Date(r.ts).getTime() - t0) / Math.max(1, t1 - t0)) * W;
  const y = (r) => H - (Math.max(0, Math.min(100, r.level)) / 100) * H;
  const d = pts.map((r, i) => `${i ? "L" : "M"}${x(r).toFixed(1)},${y(r).toFixed(1)}`).join(" ");
  const fmt = (t) => long
    ? new Date(t).toLocaleDateString([], { day: "numeric", month: "short" })
    : new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="Water level over time">
        {[25, 50, 75].map((g) => <line key={g} x1="0" x2={W} y1={H - (g / 100) * H} y2={H - (g / 100) * H} className="grid" />)}
        <path d={d} className="line" />
      </svg>
      <div className="chart-axis"><span>{fmt(t0)}</span><span>{fmt(t1)}</span></div>
    </div>
  );
}

export function fmtTime(t) {
  return t ? new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "—";
}

const STATUS_LABEL = { open: "Open", in_progress: "In progress", escalated: "Escalated", resolved: "Resolved" };

// Issues list with notes and the status buttons the role is allowed to use
export function IssuesPanel({ role, issues, reload, users = [], setupLink }) {
  const [msg, setMsg] = useState(null);
  const [notes, setNotes] = useState({});
  const paged = usePaged(issues);                 // 10 requests a page
  const nameOf = (id) => users.find((u) => u.id === id)?.name || users.find((u) => u.id === id)?.email || `User #${id}`;
  const actions = {
    owner: [["resolved", "Close"]],
    technician: [["in_progress", "Working on it"], ["escalated", "Escalate to supporter"], ["resolved", "Resolved"]],
    supporter: [["in_progress", "Working on it"], ["resolved", "Resolved"]],
    developer: [["open", "Reopen"], ["resolved", "Resolved"]],
    admin: [["open", "Reopen"], ["in_progress", "Working on it"], ["escalated", "Escalate"], ["resolved", "Resolved"]],
  }[role] || [];

  async function remove(i) {
    await api(`/api/issues/${i.id}`, { method: "DELETE" });
    setMsg({ ok: true, text: `Request #${i.id} deleted` });
    reload();
  }

  async function setStatus(id, status) {
    await attempt(() => api(`/api/issues/${id}`, { method: "PATCH", body: { status } }), "Status updated", setMsg);
    reload();
  }
  async function addNote(id) {
    const text = (notes[id] || "").trim();
    if (!text) return;
    const r = await attempt(() => api(`/api/issues/${id}/notes`, { method: "POST", body: { text } }), "Reply added", setMsg);
    if (r) setNotes({ ...notes, [id]: "" });
    reload();
  }

  if (!issues) return <div className="muted">Loading…</div>;
  if (!issues.length) return <div className="muted">No issues.</div>;
  return (
    <div className="issues">
      <Msg msg={msg} />
      {paged.pageRows.map((i) => (
        <div className={`issue status-${i.status}`} key={i.id}>
          <div className="issue-head">
            <strong>#{i.id} {i.title}</strong>
            <span className={`pill pill-${i.status}`}>{STATUS_LABEL[i.status]}</span>
          </div>
          <div className="muted small">
            {role !== "owner" && <>{i.raised_by_role === "technician" ? "Technician request" : "Owner help request"} · User: {nameOf(i.owner_id)} · </>}
            {i.controller_id || "no device"} · raised {fmtTime(i.created_at)}
            {i.resolved_at && <> · resolved {fmtTime(i.resolved_at)}</>}
            {setupLink && <> · <Link to={setupLink(i)}>Open setup</Link></>}
          </div>
          {i.description && <p>{i.description}</p>}
          {i.notes.map((n) => (
            <div className="note" key={n.id}><span className="muted small">{n.author_role} · {fmtTime(n.created_at)}</span><div>{n.text}</div></div>
          ))}
          {i.status !== "resolved" && (
            <div className="row">
              <input placeholder="Write a reply…" value={notes[i.id] || ""} onChange={(e) => setNotes({ ...notes, [i.id]: e.target.value })} />
              <button className="ghost" onClick={() => addNote(i.id)}>Reply</button>
            </div>
          )}
          <div className="row wrap">
            {actions.filter(([s]) => s !== i.status).map(([s, label]) => (
              <button key={s} className="small-btn" onClick={() => setStatus(i.id, s)}>{label}</button>
            ))}
            <ConfirmButton question={`Delete request #${i.id}?`} detail="Its replies are deleted too. This can't be undone." onConfirm={() => remove(i)}>Delete</ConfirmButton>
          </div>
        </div>
      ))}
      <Pager p={paged} noun="requests" />
    </div>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="row wrap">{children}</div>}
    </div>
  );
}

export function RangeTabs({ value, onChange, options }) {
  return (
    <div className="seg" role="tablist">
      {options.map(([v, l]) => (
        <button key={v} role="tab" aria-selected={value === v} className={value === v ? "active" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

// Vertical bars. series: [{key, label, color}] stacked per item.
export function BarChart({ data, series, labelKey = "label", fmtLabel = (x) => x, height = 160, unit = "" }) {
  if (!data || !data.length) return <div className="muted small">No data yet.</div>;
  return <Bars data={data} series={series} labelKey={labelKey} fmtLabel={fmtLabel} height={height} unit={unit} />;
}

function Bars({ data, series, labelKey, fmtLabel, height, unit }) {
  const mounted = useMounted();
  const totals = data.map((d) => series.reduce((a, s) => a + (Number(d[s.key]) || 0), 0));
  const max = Math.max(1, ...totals);
  const every = Math.ceil(data.length / 10);
  return (
    <div className="bars-wrap">
      <div className="bars" style={{ height }}>
        {data.map((d, i) => (
          <div className="bar-col" key={i} data-tip={`${fmtLabel(d[labelKey])}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ""}${d[s.key] ?? 0}${unit}`).join(", ")}`}>
            <div className="bar-stack" style={{ height: mounted ? `${(totals[i] / max) * 100}%` : "0%", transitionDelay: `${i * 25}ms` }}>
              {series.map((s) => (
                <div key={s.key} style={{ flexGrow: Number(d[s.key]) || 0, background: s.color }} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="bar-labels">
        {data.map((d, i) => {
          const last = i === data.length - 1;
          const show = last || (i % every === 0 && data.length - 1 - i >= every);
          return <span key={i}>{show ? fmtLabel(d[labelKey]) : ""}</span>;
        })}
      </div>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
        </div>
      )}
    </div>
  );
}

// Horizontal bars for "top N" lists
export function HBars({ items, color = "var(--role, var(--brand))" }) {
  const mounted = useMounted();
  if (!items || !items.length) return <div className="muted small">No data yet.</div>;
  const max = Math.max(1, ...items.map((x) => x.value));
  return (
    <div className="hbars">
      {items.map((x) => (
        <div className="hbar" key={x.label}>
          <span className="hbar-label">{x.label}</span>
          <span className="hbar-track"><span style={{ width: mounted ? `${(x.value / max) * 100}%` : "0%", background: color }} /></span>
          <span className="hbar-value">{x.value}</span>
        </div>
      ))}
    </div>
  );
}

// Two-part ring (e.g. online vs offline)
export function Donut({ a, b, aLabel, bLabel, aColor = "var(--ok)", bColor = "var(--line)" }) {
  const mounted = useMounted();
  const total = a + b;
  const frac = total ? a / total : 0;
  const shown = useCountUp(total ? Math.round(frac * 100) : 0);
  const R = 40, C = 2 * Math.PI * R;
  return (
    <div className="donut">
      <svg viewBox="0 0 100 100" width="120" height="120" aria-label={`${aLabel} ${a}, ${bLabel} ${b}`}>
        <circle cx="50" cy="50" r={R} fill="none" stroke={total ? bColor : "var(--line)"} strokeWidth="12" />
        {frac > 0 && (
          <circle className="donut-arc" cx="50" cy="50" r={R} fill="none" stroke={aColor} strokeWidth="12" strokeDasharray={`${(mounted ? frac : 0) * C} ${C}`}
            transform="rotate(-90 50 50)" strokeLinecap={frac < 1 ? "round" : "butt"} />
        )}
        <text x="50" y="55" textAnchor="middle" className="donut-text">{total ? `${shown}%` : "—"}</text>
      </svg>
      <div className="legend vertical">
        <span><i style={{ background: aColor }} />{aLabel}: {a}</span>
        <span><i style={{ background: bColor }} />{bLabel}: {b}</span>
      </div>
    </div>
  );
}

export function minutesText(m) {
  if (m == null) return "—";
  if (m < 60) return `${Math.round(m)} min`;
  return `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
}
