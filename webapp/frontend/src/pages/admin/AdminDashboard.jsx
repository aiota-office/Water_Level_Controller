// Admin dashboard: the headline numbers, what needs attention now, and the trends.
import { Link } from "react-router-dom";
import { BarChart, LiveBadge, PageHead, RangeTabs, useLoad } from "../../components/common.jsx";
import { Pager, usePaged } from "../../components/Pager.jsx";
import { useState } from "react";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";
import { Empty, hoursText, Kpi } from "./kit.jsx";

const ATT_ICON = { offline: "wifi", alert: "alert", request: "inbox", service: "wrench", delivery: "mail", firmware: "bolt", enquiry: "chat" };

function attentionLink(a) {
  if (a.type === "device") return `/admin/devices?q=${encodeURIComponent(a.id)}`;
  if (a.type === "request") return `/admin/requests?open=${a.id}`;
  if (a.type === "alerts") return "/admin/alerts?failed=1";
  if (a.type === "firmware") return "/admin/firmware";
  if (a.type === "enquiry") return "/admin/enquiries";
  return "/admin";
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const day = (d) => new Date(d + "T00:00").toLocaleDateString([], { day: "numeric", month: "short" });

// One trend chart with its own period filter: quick ranges, All, or a From / To date range.
function TrendCard({ title, kind, presets, start, series }) {
  const [range, setRange] = useState(start);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const custom = range === "custom";
  const q = custom ? `start=${from}&end=${to}` : range === "all" ? "" : `days=${range}`;
  const [t] = useLoad(`/api/admin/trend?kind=${kind}&${q}`, 30000);
  const fmt = (l) => (l.length === 7
    ? new Date(l + "-01T00:00").toLocaleDateString([], { month: "short", ...(t && t.rows.length > 12 ? { year: "2-digit" } : {}) })
    : day(l));
  const full = (d) => new Date(d + "T00:00").toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  const label = t ? `${full(t.from)} – ${full(t.to)}` : "";
  return (
    <section className="card trend-card">
      <div className="trend-head">
        <h2>{title}</h2>
        <RangeTabs value={range} onChange={setRange} options={[...presets, ["all", "All"], ["custom", "Dates"]]} />
      </div>
      {custom && (
        <div className="hist-filter trend-dates">
          <label>From<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {!t ? <div className="muted small">Loading…</div> : (
        <>
          <BarChart key={`${range}${from}${to}`} data={t.rows} labelKey="label" fmtLabel={fmt} series={series} />
          <div className="muted small trend-foot">{label}{label ? " · " : ""}{t.total} in total</div>
        </>
      )}
    </section>
  );
}

export default function AdminDashboard() {
  const [o, , error] = useLoad("/api/admin/overview", 30000);
  const attP = usePaged(o?.attention, undefined, 5);
  if (error && !o) return <div className="card warn-text">{error}</div>;
  if (!o) return <div className="muted">Loading…</div>;
  const k = o.kpis;
  const c = k.controllers;
  return (
    <div className="stack admin-page">
      <PageHead title="Dashboard" sub="The whole service at a glance. What needs you comes first.">
        <LiveBadge at={new Date(o.generated_at).getTime()} />
      </PageHead>

      <div className="kpis">
        <Kpi icon="home" label="Sites live" value={k.sites} sub={`${k.owners} owner accounts`} />
        <Kpi icon="wifi" label="Controllers online" value={pct(c.online, c.installed)} sub={`${c.online} of ${c.installed} installed · ${c.in_stock} in stock`}
          tone={c.installed && c.online / c.installed < 0.9 ? "var(--warn)" : "var(--ok)"} />
        <Kpi icon="inbox" label="Open requests" value={k.requests.open}
          sub={k.requests.escalated ? `${k.requests.escalated} escalated` : "none escalated"} tone={k.requests.escalated ? "var(--warn)" : undefined} />
        <Kpi icon="alert" label="Alerts now" value={k.alerts.active} sub={k.alerts.critical ? `${k.alerts.critical} critical` : "no critical"}
          tone={k.alerts.critical ? "var(--danger)" : undefined} />
        <Kpi icon="bolt" label="Firmware up to date" value={pct(k.firmware.up_to_date, k.firmware.known)}
          sub={Object.entries(k.firmware.latest).map(([kind, v]) => `${kind === "motor" ? "Controller" : "Sensor"} ${v}`).join(" · ") || "no current version set"} />
        <Kpi icon="clock" label="Avg time to solve" value={k.requests.avg_resolve_hours == null ? "—" : hoursText(k.requests.avg_resolve_hours)}
          sub={`${k.requests.resolved_30d} solved in 30 days`} />
      </div>

      <div className="admin-grid">
        <section className="card admin-attention">
          <div className="card-head">
            <h2><Icon name="alert" size={18} /> Needs attention</h2>
            <span className="muted small">{o.attention_total} item{o.attention_total === 1 ? "" : "s"}</span>
          </div>
          {!o.attention.length ? <Empty>Nothing needs you right now.</Empty> : (
            <ul className="att-list">
              {attP.pageRows.map((a, i) => (
                <li key={`${a.kind}-${a.id}-${i}`} className={`att att-${a.level}`}>
                  <span className="att-icon"><Icon name={ATT_ICON[a.kind] || "info"} size={16} /></span>
                  <Link to={attentionLink(a)} className="att-text">
                    <strong>{a.text}</strong>
                    {a.sub && <small>{a.sub}</small>}
                  </Link>
                  <span className={`pill att-level-${a.level}`}>{a.level === "critical" ? "Critical" : "Warning"}</span>
                </li>
              ))}
            </ul>
          )}
          <Pager p={attP} noun="items" />
        </section>

        <div className="stack">
          <section className="card">
            <h2>People</h2>
            <div className="people-counts">
              {["owner", "technician", "supporter", "developer", "admin"].map((r) => (
                <Link key={r} to={`/admin/users?role=${r}`} className="people-count" style={{ "--rb": ROLES[r].color }}>
                  <strong>{k.users[r] ?? 0}</strong><span>{ROLES[r].short}s</span>
                </Link>
              ))}
            </div>
            <p className="muted small">{k.active_logins_24h} people used the app in the last 24 hours.</p>
          </section>
          <section className="card">
            <h2>Quick actions</h2>
            <div className="quick">
              <Link to="/admin/users?new=1"><Icon name="plus" size={16} /> Create an account</Link>
              <Link to="/admin/settings#announcements"><Icon name="megaphone" size={16} /> Post an announcement</Link>
              <Link to="/admin/health#backups"><Icon name="database" size={16} /> Back up the database</Link>
              <Link to="/admin/reports"><Icon name="chart" size={16} /> Monthly report</Link>
            </div>
          </section>
        </div>
      </div>

      <div className="admin-grid three">
        <TrendCard title="Requests" kind="requests" start="14" presets={[["7", "7d"], ["14", "14d"], ["30", "30d"]]}
          series={[{ key: "opened", label: "Opened", color: "var(--warn)" }, { key: "resolved", label: "Solved", color: "var(--ok)" }]} />
        <TrendCard title="Alerts" kind="alerts" start="14" presets={[["7", "7d"], ["14", "14d"], ["30", "30d"]]}
          series={[{ key: "critical", label: "Critical", color: "var(--danger)" }, { key: "warning", label: "Warning", color: "var(--warn)" }]} />
        <TrendCard title="Installations" kind="installs" start="365" presets={[["180", "6m"], ["365", "12m"], ["730", "24m"]]}
          series={[{ key: "count", label: "Installed", color: "var(--role)" }]} />
      </div>

      {Object.keys(k.firmware.latest).length === 0 && (
        <p className="muted small">No current firmware version is set in the firmware library, so "up to date" can't be worked out yet.</p>
      )}
    </div>
  );
}
