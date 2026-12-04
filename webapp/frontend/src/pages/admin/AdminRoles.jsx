// Admin → Roles and access: what each login can do (also the admin's Help page), with how many accounts each has.
// Role cards on top, then the access table grouped by topic, then a short guide to the admin pages.
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHead, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";

const ORDER = ["owner", "technician", "supporter", "developer", "admin"];
const ROLE_ICON = { owner: "home", technician: "plus", supporter: "inbox", developer: "chip", admin: "shield" };
// yes / own (only their own or their users') / no, in the order of ORDER
const MATRIX = [
  ["Watching the water", "drop", [
    ["See tank levels and the motor", "own", "own", "yes", "yes", "yes"],
    ["Switch the motor and set schedules", "own", "own", "yes", "yes", "yes"],
    ["Map of all sites", "no", "own", "yes", "no", "yes"],
  ]],
  ["Help and support", "inbox", [
    ["Raise a help request", "own", "own", "no", "no", "no"],
    ["Answer requests", "no", "own", "yes", "yes", "yes"],
  ]],
  ["People", "users", [
    ["Create owner accounts", "no", "yes", "yes", "no", "yes"],
    ["Create staff accounts", "no", "no", "no", "yes", "yes"],
    ["Disable accounts, reset passwords", "no", "own", "yes", "yes", "yes"],
    ["Change roles, sign anyone out", "no", "no", "no", "no", "yes"],
  ]],
  ["Devices and firmware", "chip", [
    ["Install and set up devices", "no", "own", "yes", "no", "yes"],
    ["Build and flash firmware", "no", "no", "no", "yes", "yes"],
    ["Update controllers over Wi-Fi", "no", "no", "no", "yes", "yes"],
  ]],
  ["Running the service", "shield", [
    ["Audit log, backups, settings, announcements", "no", "no", "no", "no", "yes"],
    ["Read-only view as another user", "no", "no", "no", "no", "yes"],
  ]],
];
const ALL_ROWS = MATRIX.flatMap(([, , rows]) => rows);
const MARK = { yes: ["check", "Yes", "yes"], own: ["user", "Own only", "own"], no: ["x", "No", "no"] };

const GUIDE_COLORS = { home: "#0b4dc4", users: "#7a5ce0", chip: "#0c8e9a", inbox: "#e08a1e", alert: "#c0392b", bolt: "#3aa935", chart: "#2f9be0", clock: "#6a7bf0", pulse: "#e0527a", wrench: "#465b84" };
const GUIDE = [
  ["home", "Dashboard", "Headline numbers and a list of what needs you now: controllers offline, escalated requests, failed alert messages, stuck updates, services due."],
  ["users", "People", "Every account. Open one to edit it, reset its password, change its role or technician, disable it, sign it out everywhere, or open a read-only view of exactly what they see."],
  ["chip", "Devices", "Every controller and sensor with its status, firmware and owner. Hand devices to another technician when someone leaves."],
  ["inbox", "Requests", "Every help request with how long it has waited. Give it to another technician or supporter, reply, or close it."],
  ["alert", "Alerts", "Every alert, and whether the email or SMS reached the owner. Send a test message to check the setup."],
  ["bolt", "Firmware", "Which version each device runs against the current one, and updates that failed or got stuck."],
  ["chart", "Reports", "Month by month installations, requests, alerts, motor hours and estimated water and electricity. Per technician too. Export to CSV."],
  ["clock", "Audit log", "Who changed what and when, for every login, including failed logins. Nothing secret is recorded."],
  ["pulse", "System health", "Server, database, data coming in, MQTT and email / SMS. Make and download database backups."],
  ["wrench", "Settings", "The home page figures, the pump size for the estimates, and announcements shown to the logins you choose."],
];

export default function AdminRoles() {
  const [o] = useLoad("/api/admin/overview");
  const [hot, setHot] = useState(-1);                 // the role column under the mouse
  const total = ALL_ROWS.length;
  const over = (i) => ({ onMouseEnter: () => setHot(i), onMouseLeave: () => setHot(-1) });
  return (
    <div className="stack admin-page">
      <PageHead title="Roles and access" sub="What each login can do. Change someone's role from their page under People." />

      <div className="rl-cards">
        {ORDER.map((r, i) => {
          const full = ALL_ROWS.filter((m) => m[i + 1] === "yes").length;
          const own = ALL_ROWS.filter((m) => m[i + 1] === "own").length;
          return (
            <article key={r} className={`rl-card ${hot === i ? "is-hot" : ""}`} style={{ "--c": ROLES[r].color, "--c2": ROLES[r].color2 }} {...over(i)}>
              <span className="rl-orb"><Icon name={ROLE_ICON[r]} size={22} /></span>
              <h3>{ROLES[r].label}</h3>
              <p className="muted small">{ROLES[r].tagline}</p>
              <div className="rl-meter" role="img" aria-label={`${full} of ${total} abilities, ${own} on their own`}>
                <i className="rl-full" style={{ width: `${(full / total) * 100}%` }} />
                <i className="rl-own" style={{ width: `${(own / total) * 100}%` }} />
              </div>
              <div className="rl-meter-text"><strong>{full}</strong> of {total}{own ? <span className="muted"> · {own} on their own</span> : null}</div>
              <Link to={`/admin/users?role=${r}`} className="rl-count"><Icon name="users" size={14} /> {o ? (o.kpis.users[r] ?? 0) : "…"} active</Link>
            </article>
          );
        })}
      </div>

      <section className="card table-scroll">
        <div className="rl-legend">
          <span><i className="rl-chip rl-yes"><Icon name="check" size={13} /></i> Can do it</span>
          <span><i className="rl-chip rl-own"><Icon name="user" size={13} /></i> Own only</span>
          <span><i className="rl-chip rl-no"><Icon name="x" size={13} /></i> No</span>
        </div>
        <table className="admin-table matrix rl-matrix">
          <thead>
            <tr>
              <th>Can they…</th>
              {ORDER.map((r, i) => (
                <th key={r} className={hot === i ? "is-hot" : ""} {...over(i)}>
                  <span className="role-badge" style={{ "--rb": ROLES[r].color }}>{ROLES[r].short}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX.flatMap(([group, icon, rows]) => [
              <tr key={group} className="rl-group"><td colSpan={ORDER.length + 1}><Icon name={icon} size={15} /> {group}</td></tr>,
              ...rows.map(([label, ...cells]) => (
                <tr key={label}>
                  <td>{label}</td>
                  {cells.map((c, i) => {
                    const [ic, text, cls] = MARK[c];
                    return (
                      <td key={i} className={`rm-mark ${hot === i ? "is-hot" : ""}`} title={text} {...over(i)}>
                        <i className={`rl-chip rl-${cls}`}><Icon name={ic} size={13} /></i><span className="sr-only">{text}</span>
                      </td>
                    );
                  })}
                </tr>
              )),
            ])}
          </tbody>
        </table>
        <p className="muted small"><Icon name="user" size={14} /> Own only: a technician sees the owners they made and the devices they installed; an owner sees their own site. Only admins can see or change an admin account.</p>
      </section>

      <section className="card">
        <h2>How the admin pages work</h2>
        <div className="guide">
          {GUIDE.map(([icon, title, text]) => (
            <div key={title} className="guide-item rl-guide" style={{ "--g": GUIDE_COLORS[icon] || "var(--role)" }}>
              <span className="guide-icon"><Icon name={icon} size={18} /></span>
              <div><strong>{title}</strong><p className="muted">{text}</p></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
