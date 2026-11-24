import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth.jsx";
import { BarChart, Donut, HBars, LiveBadge, PageHead, Tiles, fmtTime, minutesText, useLoad, useMounted } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { DateFilter, Pager, usePaged } from "../../components/Pager.jsx";

const monthName = (m) => new Date(`${m}-01T00:00`).toLocaleDateString([], { month: "short" });
const dayName = (d) => new Date(`${d}T00:00`).toLocaleDateString([], { weekday: "short" });

export default function StaffAnalytics() {
  const { user } = useAuth();
  const [a, reload] = useLoad("/api/analytics", 30000);
  const [at, setAt] = useState(null);
  useEffect(() => { if (a) setAt(Date.now()); }, [a]);
  if (!a) return <div className="muted">Loading…</div>;
  return user.role === "technician" ? <Technician a={a} at={at} reload={reload} /> : <Supporter a={a} />;
}

function LevelBars({ levels }) {
  const mounted = useMounted();
  if (!levels?.length) return <div className="muted small">No live tank levels yet. They appear once controllers report over Wi-Fi (or you read them over USB).</div>;
  return (
    <div className="level-bars">
      {levels.map((l) => (
        <div className="level-row" key={l.sensor}>
          <span className="level-name"><strong>{l.owner}</strong><small>{l.type === "G" ? "Ground" : "Overhead"} · {l.sensor}</small></span>
          <span className="level-track"><span className={l.level < 20 ? "low" : ""} style={{ width: mounted ? `${Math.min(100, l.level)}%` : "0%" }} /></span>
          <strong className="level-val">{Math.round(l.level)}%</strong>
        </div>
      ))}
    </div>
  );
}

// Motor starts and stops, 10 at a time, with page numbers and a from / to date filter
function MotorActivity({ events }) {
  const p = usePaged(events, (e) => e.ts);
  if (!events?.length) return <div className="muted small">No motor starts or stops in the last 30 days.</div>;
  return (
    <div className="hist">
      <DateFilter p={p} />
      {!p.shown.length ? <div className="muted small">Nothing on those dates.</div> : (
        <>
          <ul className="timeline">
            {p.pageRows.map((e, i) => (
              <li key={`${e.ts}-${e.controller}-${i}`} className={e.on ? "tl-ok" : "tl-info"}>
                <span className="tl-dot"><Icon name={e.on ? "play" : "stop"} size={13} /></span>
                <span className="tl-body"><span><strong>{e.on ? "Motor ON" : "Motor OFF"}</strong> · {e.owner || e.controller}</span><small>{fmtTime(e.ts)} · {e.controller}{e.reason ? ` · ${e.reason}` : ""}</small></span>
              </li>
            ))}
          </ul>
          <Pager p={p} />
        </>
      )}
    </div>
  );
}

function AlertsPerUser({ rows }) {
  const p = usePaged(rows, (r) => r.added_at);
  if (!rows.length) return <div className="muted small">No users yet.</div>;
  return (
    <>
      <DateFilter p={p} label="Added" />
      {!p.shown.length && <div className="muted small">No users were added on those dates.</div>}
      {p.shown.length > 0 && <div className="table-scroll">
        <table className="heat-table">
          <thead><tr><th>User</th><th>Added</th><th>Devices</th><th>Sensor offline</th><th>Controller offline</th><th>Sensor error</th><th>Health</th></tr></thead>
          <tbody>
            {p.pageRows.map((r) => {
              const bad = r.sensor_offline + r.device_offline + r.sensor_error;
              const pct = r.devices ? Math.max(0, Math.round(((r.devices - r.sensor_offline - r.device_offline) / r.devices) * 100)) : 0;
              return (
                <tr key={r.owner_id}>
                  <td><Link to={`/technician/users/${r.owner_id}`}>{r.owner}</Link></td>
                  <td className="small muted">{r.added_at ? new Date(r.added_at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—"}</td><td>{r.devices}</td>
                  <td><span className={`heat ${r.sensor_offline ? "hot" : ""}`}>{r.sensor_offline}</span></td>
                  <td><span className={`heat ${r.device_offline ? "hot" : ""}`}>{r.device_offline}</span></td>
                  <td><span className={`heat ${r.sensor_error ? "warm" : ""}`}>{r.sensor_error}</span></td>
                  <td><span className="mini-health"><span style={{ width: `${pct}%`, background: bad ? "var(--warn)" : "var(--ok)" }} /></span> {r.devices ? `${pct}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
      <Pager p={p} noun="users" />
    </>
  );
}

function Technician({ a, at, reload }) {
  const k = a.kinds || { motor: { online: 0, total: 0 }, sensor: { online: 0, total: 0 } };
  const run = a.run_per_day || [];
  const runTotal = run.reduce((x, d) => x + d.minutes, 0);
  const starts = run.reduce((x, d) => x + d.starts, 0);
  const cmd = a.commands_30d || {};
  const cmdTotal = Object.values(cmd).reduce((x, n) => x + n, 0);
  return (
    <div className="stack">
      <PageHead title="Analytics" sub="Installations, device health, motor activity and alerts across your users">
        <LiveBadge at={at} />
        <button className="small-btn" onClick={reload}><Icon name="refresh" size={14} /> Refresh</button>
      </PageHead>
      <Tiles items={[
        { label: "Users", value: a.users ?? a.alerts_per_user.length, icon: <Icon name="users" size={18} /> },
        { label: "Devices online", value: `${a.devices.online}/${a.devices.total}`, icon: <Icon name="pulse" size={18} />, accent: a.devices.total > 0 && a.devices.online === a.devices.total },
        { label: "Installations (12 months)", value: a.installations_per_month.reduce((x, m) => x + m.count, 0), icon: <Icon name="wrench" size={18} /> },
        { label: "Motor run time, 7 days", value: Math.round(runTotal), sub: `${minutesText(runTotal)} · ${starts} starts`, icon: <Icon name="bolt" size={18} /> },
        { label: "Open requests", value: a.owner_issues_open + a.open_requests_to_supporter, sub: `${a.open_requests_to_supporter} with a supporter`, icon: <Icon name="chat" size={18} /> },
      ]} />

      <div className="two-col">
        <section className="card chart-card">
          <h2>Motor run time per day</h2>
          <BarChart data={run} labelKey="date" fmtLabel={dayName} unit=" min" series={[{ key: "minutes", label: "Minutes", color: "var(--water)" }]} />
          <p className="muted small">All your controllers together, last 7 days.</p>
        </section>
        <section className="card chart-card">
          <h2>Installations per month</h2>
          <BarChart data={a.installations_per_month} labelKey="month" fmtLabel={monthName} series={[{ key: "count", label: "Installations", color: "var(--role)" }]} />
        </section>
      </div>

      <div className="three-col">
        <section className="card">
          <h2>Motor controllers</h2>
          <Donut a={k.motor.online} b={k.motor.total - k.motor.online} aLabel="Online" bLabel="Offline" bColor="var(--danger)" />
        </section>
        <section className="card">
          <h2>Sensor nodes</h2>
          <Donut a={k.sensor.online} b={k.sensor.total - k.sensor.online} aLabel="Online" bLabel="Offline" bColor="var(--danger)" />
        </section>
        <section className="card">
          <h2>Wi-Fi commands (30 days)</h2>
          {!cmdTotal ? <div className="muted small">No Wi-Fi commands sent yet.</div> : (
            <HBars items={[["Done", cmd.done], ["Waiting", (cmd.pending || 0) + (cmd.sent || 0)], ["Failed", cmd.failed]].map(([label, value]) => ({ label, value: value || 0 }))} />
          )}
        </section>
      </div>

      <div className="two-col">
        <section className="card">
          <h2>Tank levels now</h2>
          <LevelBars levels={a.levels} />
        </section>
        <section className="card">
          <h2>Recent motor activity</h2>
          <MotorActivity events={a.recent_events} />
        </section>
      </div>

      <section className="card">
        <h2>Alerts per user</h2>
        <AlertsPerUser rows={a.alerts_per_user} />
      </section>
    </div>
  );
}

function Supporter({ a }) {
  return (
    <div className="stack">
      <PageHead title="Analytics" sub="How requests are being handled" />
      <Tiles items={[
        { label: "Open requests", value: a.requests.open },
        { label: "Resolved", value: a.requests.resolved },
        { label: "Average time to resolve", value: a.avg_resolve_hours == null ? "—" : `${a.avg_resolve_hours} h` },
      ]} />
      <div className="two-col">
        <section className="card">
          <h2>Open vs resolved</h2>
          <Donut a={a.requests.resolved} b={a.requests.open} aLabel="Resolved" bLabel="Open" bColor="var(--warn)" />
        </section>
        <section className="card">
          <h2>Requests per technician</h2>
          <HBars items={a.per_technician.map((x) => ({ label: x.technician, value: x.count }))} />
        </section>
      </div>
      <section className="card">
        <h2>Most common issues</h2>
        <HBars items={a.most_common.map((x) => ({ label: x.title, value: x.count }))} />
      </section>
    </div>
  );
}
