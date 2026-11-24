// Technician dashboard: greeting, quick actions, fleet health, what needs attention, and every user's tanks live.
import { Link } from "react-router-dom";
import { useAuth } from "../../auth.jsx";
import Avatar from "../../components/Avatar.jsx";
import { LiveBadge, Tiles, flagText, fmtTime, useCountUp, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import UserCards from "./UserCards.jsx";
import { useEffect, useState } from "react";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function HealthRing({ online, total }) {
  const pct = total ? Math.round((online / total) * 100) : 0;
  const shown = useCountUp(pct);
  const R = 52, C = 2 * Math.PI * R;
  const color = !total ? "var(--line)" : pct >= 80 ? "var(--ok)" : pct >= 50 ? "var(--warn)" : "var(--danger)";
  return (
    <div className="health-ring">
      <svg viewBox="0 0 130 130" width="150" height="150">
        <circle cx="65" cy="65" r={R} fill="none" stroke="var(--line)" strokeWidth="12" />
        {pct > 0 && <circle cx="65" cy="65" r={R} fill="none" stroke={color} strokeWidth="12" strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * C} ${C}`} transform="rotate(-90 65 65)" style={{ transition: "stroke-dasharray 1s cubic-bezier(.2,.8,.2,1)" }} />}
      </svg>
      <div className="health-ring-text"><strong>{total ? `${shown}%` : "—"}</strong><small>online</small></div>
    </div>
  );
}

export default function StaffHome() {
  const { user } = useAuth();
  const [owners] = useLoad("/api/users?role=owner", 60000);
  const [devices] = useLoad("/api/devices", 15000);
  const [stats] = useLoad("/api/stats", 30000);
  const [due] = useLoad("/api/service/due", 120000);   // pumps due for their service
  const [at, setAt] = useState(null);
  useEffect(() => { if (devices) setAt(Date.now()); }, [devices]);
  const iss = stats?.issues || {};
  const devs = devices || [];
  const ctrls = devs.filter((d) => d.kind === "motor");
  const sensors = devs.filter((d) => d.kind === "sensor");
  const ownerName = (id) => { const o = owners?.find((x) => x.id === id); return o ? o.name || o.email : "No user"; };
  const motorsOn = ctrls.filter((c) => c.online && c.status?.motor?.on).length;

  // What needs the technician's attention, worst first
  const attention = [];
  for (const d of devs) {
    if (d.owner_id && !d.online) attention.push({ key: `off-${d.device_id}`, tone: "bad", icon: "wifi", text: `${d.device_id} is offline`, sub: `${ownerName(d.owner_id)} · last heard ${fmtTime(d.last_seen)}`, to: `users/${d.owner_id}` });
  }
  for (const c of ctrls) {
    const st = c.status || {};
    if (st.motor?.fault) attention.unshift({ key: `fault-${c.device_id}`, tone: "bad", icon: "alert", text: `${c.device_id}: ${st.motor.fault}`, sub: ownerName(c.owner_id), to: `users/${c.owner_id}` });
    for (const s of st.sensors || []) {
      if (s.flags) attention.push({ key: `flag-${s.id}`, tone: "warn", icon: "tank", text: `${s.id}: ${flagText(s.flags)}`, sub: ownerName(c.owner_id), to: `users/${c.owner_id}` });
    }
  }
  for (const d of due || []) attention.push({ key: `svc-${d.controller_id}`, tone: "warn", icon: "wrench", text: `${d.controller_id}: service due`, sub: `${d.owner || "No user"} · ${d.why}`, to: `users/${d.owner_id}` });
  const openIssues = (iss.open || 0) + (iss.in_progress || 0);
  if (openIssues) attention.unshift({ key: "issues", tone: "warn", icon: "chat", text: `${openIssues} owner request${openIssues > 1 ? "s" : ""} waiting`, sub: "Reply or escalate", to: "requests" });

  const online = devs.filter((d) => d.online).length;
  return (
    <div className="stack">
      <section className="hero-card">
        <div className="hero-left">
          <Avatar user={user} size={64} ring />
          <div>
            <div className="hero-date">{new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</div>
            <h1>{greeting()}{user.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
            <p className="muted">
              {devices ? <>{online} of {devs.length} devices online · {motorsOn} motor{motorsOn === 1 ? "" : "s"} running · {attention.length ? <strong className="warn-text">{attention.length} need{attention.length === 1 ? "s" : ""} attention</strong> : <strong className="ok-text">all good</strong>}</> : "Loading your sites…"}
            </p>
          </div>
        </div>
        <div className="hero-actions">
          <Link className="btn hero-cta" to="/technician/install"><Icon name="plus" size={18} /> New installation</Link>
          <LiveBadge at={at} />
        </div>
      </section>

      <div className="quick-grid">
        {[
          ["install", "plus", "New installation", "Step-by-step setup"],
          ["users", "users", "My users", `${owners ? owners.length : "—"} users`],
          ["requests", "chat", "Requests", `${openIssues} open`],
          ["map", "target", "Map", "All your sites"],
          ["analytics", "chart", "Analytics", "Health and trends"],
        ].map(([to, icon, title, sub], i) => (
          <Link key={to} to={`/technician/${to}`} className="quick-card" style={{ animationDelay: `${i * 60}ms` }}>
            <span className="quick-icon"><Icon name={icon} size={22} /></span>
            <span><strong>{title}</strong><small>{sub}</small></span>
            <Icon name="next" size={16} />
          </Link>
        ))}
      </div>

      <Tiles items={[
        { label: "My users", value: owners ? owners.length : "—", icon: <Icon name="users" size={18} /> },
        { label: "Controllers online", value: devices ? `${ctrls.filter((d) => d.online).length}/${ctrls.length}` : "—", icon: <Icon name="chip" size={18} /> },
        { label: "Sensors online", value: devices ? `${sensors.filter((d) => d.online).length}/${sensors.length}` : "—", icon: <Icon name="antenna" size={18} /> },
        { label: "Motors running now", value: devices ? motorsOn : "—", icon: <Icon name="bolt" size={18} />, accent: motorsOn > 0 },
        { label: "Requests with supporter", value: stats ? iss.escalated || 0 : "—", icon: <Icon name="inbox" size={18} /> },
      ]} />

      <div className="dash-grid">
        <section className="card">
          <h2>Fleet health</h2>
          <div className="health">
            <HealthRing online={online} total={devs.length} />
            <div className="health-bars">
              {[["Motor controllers", ctrls], ["Sensor nodes", sensors]].map(([label, list]) => {
                const on = list.filter((d) => d.online).length;
                return (
                  <div key={label}>
                    <div className="row small"><span className="grow">{label}</span><strong>{on}/{list.length}</strong></div>
                    <div className="hbar-track"><span style={{ width: `${list.length ? (on / list.length) * 100 : 0}%`, background: "var(--ok)" }} /></div>
                  </div>
                );
              })}
              <p className="muted small">A device is online when the controller has reported over Wi-Fi in the last 3 minutes, or you read it over USB.</p>
            </div>
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h2>Needs attention</h2>{attention.length > 0 && <span className="pill">{attention.length}</span>}</div>
          {!devices ? <div className="muted">Loading…</div> : !attention.length ? (
            <div className="all-good"><span>✓</span><div><strong>Everything looks fine</strong><div className="muted small">No offline devices, faults or waiting requests.</div></div></div>
          ) : (
            <ul className="attention">
              {attention.slice(0, 7).map((a) => (
                <li key={a.key}><Link to={`/technician/${a.to}`} className={a.tone}>
                  <span className="att-icon"><Icon name={a.icon} size={16} /></span>
                  <span className="grow"><strong>{a.text}</strong><small>{a.sub}</small></span>
                  <Icon name="next" size={14} />
                </Link></li>
              ))}
              {attention.length > 7 && <li className="muted small">and {attention.length - 7} more</li>}
            </ul>
          )}
        </section>
      </div>

      <div className="card-head section-head"><h2>Your sites, live</h2><Link to="/technician/users" className="small">All users →</Link></div>
      <UserCards owners={owners} devices={devices} />
    </div>
  );
}
