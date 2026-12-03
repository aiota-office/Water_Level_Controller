// Admin → Roles and access: what each login can do (also the admin's Help page), with how many accounts each has.
import { Link } from "react-router-dom";
import { PageHead, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";

const ORDER = ["owner", "technician", "supporter", "developer", "admin"];
// yes / own (only their own or their users') / no
const MATRIX = [
  ["See tank levels and the motor", "own", "own", "yes", "yes", "yes"],
  ["Switch the motor and set schedules", "own", "own", "yes", "yes", "yes"],
  ["Raise a help request", "own", "own", "no", "no", "no"],
  ["Answer requests", "no", "own", "yes", "yes", "yes"],
  ["Create owner accounts", "no", "yes", "yes", "no", "yes"],
  ["Create staff accounts", "no", "no", "no", "yes", "yes"],
  ["Install and set up devices", "no", "own", "yes", "no", "yes"],
  ["Build and flash firmware", "no", "no", "no", "yes", "yes"],
  ["Update controllers over Wi-Fi", "no", "no", "no", "yes", "yes"],
  ["Map of all sites", "no", "own", "yes", "no", "yes"],
  ["Disable accounts, reset passwords", "no", "own", "yes", "yes", "yes"],
  ["Change roles, sign anyone out", "no", "no", "no", "no", "yes"],
  ["Audit log, backups, settings, announcements", "no", "no", "no", "no", "yes"],
  ["Read-only view as another user", "no", "no", "no", "no", "yes"],
];
const MARK = { yes: ["check", "Yes", "ok"], own: ["user", "Own only", "own"], no: ["x", "No", "no"] };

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
  return (
    <div className="stack admin-page">
      <PageHead title="Roles and access" sub="What each login can do. Change someone's role from their page under People." />
      <section className="card table-scroll">
        <table className="admin-table matrix">
          <thead><tr><th>Can they…</th>{ORDER.map((r) => (
            <th key={r}><span className="role-badge" style={{ "--rb": ROLES[r].color }}>{ROLES[r].short}</span>
              {o && <div className="cell-sub"><Link to={`/admin/users?role=${r}`}>{o.kpis.users[r] ?? 0} active</Link></div>}</th>
          ))}</tr></thead>
          <tbody>
            {MATRIX.map(([label, ...cells]) => (
              <tr key={label}><td>{label}</td>{cells.map((c, i) => {
                const [icon, text, cls] = MARK[c];
                return <td key={i} className={`rm-mark rm-${cls}`} title={text}><Icon name={icon} size={16} /><span className="sr-only">{text}</span></td>;
              })}</tr>
            ))}
          </tbody>
        </table>
        <p className="muted small"><Icon name="user" size={14} /> Own only: a technician sees the owners they made and the devices they installed; an owner sees their own site. Only admins can see or change an admin account.</p>
      </section>
      <section className="card">
        <h2>How the admin pages work</h2>
        <div className="guide">
          {GUIDE.map(([icon, title, text]) => (
            <div key={title} className="guide-item"><span className="guide-icon"><Icon name={icon} size={18} /></span><div><strong>{title}</strong><p className="muted">{text}</p></div></div>
          ))}
        </div>
      </section>
    </div>
  );
}
