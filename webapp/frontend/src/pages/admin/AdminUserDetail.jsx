// Admin → one account: details, every action on it, its logins, devices, requests and history.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, setViewToken } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import Avatar from "../../components/Avatar.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Msg, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";
import { Empty, RoleBadge, StatusDot, ago } from "./kit.jsx";
import { Paged } from "../../components/Pager.jsx";

const STAFF = ["admin", "developer", "technician", "supporter"];
const STATUS = { open: "Open", in_progress: "In progress", escalated: "Escalated", resolved: "Resolved" };

export default function AdminUserDetail() {
  const { userId } = useParams();
  const { user: me } = useAuth();
  const nav = useNavigate();
  const [d, reload, error] = useLoad(`/api/admin/users/${userId}`);
  const [techs] = useLoad("/api/admin/users?role=technician&state=active&limit=500");
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState(null);
  const [pw, setPw] = useState("");

  if (error) return <div className="card">{error} <Link to="/admin/users">Back to people</Link></div>;
  if (!d) return <div className="muted">Loading…</div>;
  const u = d.user;
  const isMe = u.id === me.id;
  const patch = (body, ok) => attempt(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body }), ok, setMsg).then(reload);

  async function viewAs() {
    const r = await attempt(() => api(`/api/admin/users/${u.id}/view-as`, { method: "POST" }), "Opened in a new tab (read-only).", setMsg);
    if (!r) return;
    setViewToken(r.token);                       // the new tab copies this tab's session storage when it opens...
    const w = window.open("/view-as", "_blank");
    setViewToken(null);                          // ...and this tab stays the admin
    if (!w) setMsg({ ok: false, text: "The browser blocked the new tab. Allow pop-ups for this site and try again." });
    reload();
  }

  return (
    <div className="stack admin-page">
      <Link to="/admin/users" className="back-link"><Icon name="back" size={16} /> People</Link>
      <section className="card person-head">
        <Avatar user={u} size={64} />
        <div className="person-id">
          <h1>{u.name || u.email}</h1>
          <div className="row wrap">
            <RoleBadge role={u.role} />
            {u.is_active ? <span className="dot on">Active</span> : <span className="dot off">Disabled</span>}
            {u.parent_id && <span className="pill">Family login</span>}
            {u.two_step && <span className="pill pill-ok" title="Asks for a code from an authenticator app after the password"><Icon name="shield" size={12} /> Two-step</span>}
            <span className="muted small">Last active {ago(u.last_active)}</span>
          </div>
          <div className="muted small">{u.email}{u.phone && ` · ${u.phone}`}</div>
        </div>
        <div className="person-actions">
          {u.role !== "admin" && u.is_active && <button type="button" onClick={viewAs}><Icon name="eye" size={16} /> View as {u.name ? u.name.split(" ")[0] : "user"}</button>}
          {u.role === "owner" && !u.parent_id && <Link className="btn ghost" to={`/admin/site/${u.id}`}><Icon name="home" size={16} /> Open site</Link>}
        </div>
      </section>
      <Msg msg={msg} />

      <div className="admin-grid">
        <section className="card">
          <div className="card-head"><h2>Details</h2>
            {!edit && <button type="button" className="ghost" onClick={() => setEdit({ name: u.name, phone: u.phone, address: u.address })}>Edit</button>}
          </div>
          {edit ? (
            <form className="grid-form" onSubmit={(e) => { e.preventDefault(); patch(edit, "Details saved").then(() => setEdit(null)); }}>
              <label>Name<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label>Phone<input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
              <label className="span2">Address<input value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></label>
              <div className="row"><button type="submit">Save</button><button type="button" className="ghost" onClick={() => setEdit(null)}>Cancel</button></div>
            </form>
          ) : (
            <dl className="facts">
              <dt>Email</dt><dd>{u.email}</dd>
              <dt>Phone</dt><dd>{u.phone || "—"}</dd>
              <dt>Address</dt><dd>{u.address || "—"}</dd>
              <dt>Created</dt><dd>{fmtTime(u.created_at)}{u.created_by && <> by {u.created_by_id ? <Link to={`/admin/users/${u.created_by_id}`}>{u.created_by}</Link> : u.created_by}</>}</dd>
              {u.devices != null && <><dt>Devices</dt><dd>{u.devices}</dd></>}
              {u.open_requests != null && <><dt>Open requests</dt><dd>{u.open_requests}</dd></>}
            </dl>
          )}
        </section>

        <section className="card">
          <h2>Account actions</h2>
          <div className="actions-list">
            {STAFF.includes(u.role) && !isMe && (
              <label className="inline">Role
                <select value={u.role} onChange={(e) => patch({ role: e.target.value }, `Role changed to ${ROLES[e.target.value].label}. Their logins were ended.`)}>
                  {STAFF.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
                </select>
              </label>
            )}
            {u.role === "owner" && !u.parent_id && (
              <label className="inline">Technician
                <select value={u.created_by_role === "technician" ? u.created_by_id : ""} onChange={(e) => e.target.value && patch({ technician_id: Number(e.target.value) }, "Technician changed")}>
                  <option value="">{u.created_by_role === "technician" ? "" : "None (choose one)"}</option>
                  {(techs || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
                </select>
              </label>
            )}
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); patch({ password: pw }, "Password reset. Their logins were ended; give them the new password.").then(() => setPw("")); }}>
              <input type="text" placeholder="New password (6+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} minLength={6} required autoComplete="off" aria-label="New password" />
              <button type="submit" className="ghost">Reset password</button>
            </form>
            <div className="row wrap">
              <ConfirmButton question={`Sign ${u.name || u.email} out everywhere?`} detail="All their phones and computers are logged out. They log in again with their password."
                onConfirm={() => attempt(() => api(`/api/admin/users/${u.id}/signout`, { method: "POST" }), "Signed out everywhere", setMsg).then(reload)}>
                Sign out everywhere
              </ConfirmButton>
              {u.two_step && !isMe && (
                <ConfirmButton question={`Turn off two-step login for ${u.name || u.email}?`} detail="Use this when they lost the phone with the authenticator app. They log in with the password alone until they turn it on again."
                  onConfirm={() => patch({ reset_two_step: true }, "Two-step login turned off for them")}>Turn off their two-step</ConfirmButton>
              )}
              {!isMe && (u.is_active
                ? <ConfirmButton question={`Disable ${u.name || u.email}?`} detail="They can't log in until you enable the account again. Nothing is deleted."
                    onConfirm={() => patch({ is_active: false }, "Account disabled")}>Disable account</ConfirmButton>
                : <button type="button" className="ghost" onClick={() => patch({ is_active: true }, "Account enabled")}>Enable account</button>)}
              {u.role === "owner" && !u.parent_id && (
                <ConfirmButton question={`Delete ${u.name || u.email}?`} detail="Their login, requests and schedules are deleted; their devices go back to stock. This can't be undone."
                  onConfirm={async () => { await api(`/api/admin/users/${u.id}`, { method: "DELETE" }); nav("/admin/users?role=owner"); }}>Delete owner</ConfirmButton>
              )}
            </div>
            {!["owner"].includes(u.role) && <p className="muted small">Staff accounts are disabled rather than deleted, so their history stays readable.</p>}
          </div>
        </section>
      </div>

      <div className="admin-grid">
        <section className="card table-scroll">
          <h2>Devices</h2>
          {!d.devices.length ? <Empty>No devices.</Empty> : (
            <Paged rows={d.devices} noun="devices">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Device</th><th>Status</th><th>Firmware</th><th>Last seen</th></tr></thead>
              <tbody>{rows.map((x) => (
                <tr key={x.device_id}>
                  <td><Link to={`/admin/devices?q=${x.device_id}`}>{x.device_id}</Link><div className="cell-sub">{x.kind === "motor" ? "Controller" : "Sensor"}{x.location && ` · ${x.location}`}</div></td>
                  <td><StatusDot ok={x.online} /></td><td>{x.fw_version || "—"}</td><td>{ago(x.last_seen)}</td>
                </tr>))}
              </tbody>
            </table>
)}</Paged>
          )}
        </section>
        <section className="card">
          <h2>Requests</h2>
          {!d.requests.length ? <Empty>No requests.</Empty> : (
            <Paged rows={d.requests} noun="requests">{(rows) => (
<ul className="plain-list">
              {rows.map((r) => (
                <li key={r.id}><Link to={`/admin/requests?open=${r.id}`}>#{r.id} {r.title}</Link>
                  <span className={`pill pill-${r.status}`}>{STATUS[r.status]}</span><span className="muted small">{fmtTime(r.created_at)}</span></li>
              ))}
            </ul>
)}</Paged>
          )}
        </section>
      </div>

      <div className="admin-grid">
        <section className="card table-scroll">
          <h2>Logins</h2>
          {!d.sessions.length ? <Empty>Never logged in.</Empty> : (
            <Paged rows={d.sessions} noun="logins">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Started</th><th>Last used</th><th>Status</th></tr></thead>
              <tbody>{rows.map((s) => (
                <tr key={s.id}><td>{fmtTime(s.created_at)}</td><td>{ago(s.last_used_at)}</td><td>{s.active ? <span className="dot on">Active</span> : <span className="dot off">Ended</span>}</td></tr>
              ))}</tbody>
            </table>
)}</Paged>
          )}
        </section>
        <section className="card">
          <h2>{u.role === "owner" ? "Family logins" : "Accounts they made"}</h2>
          {u.role === "owner" ? (!d.family.length ? <Empty>No family logins.</Empty> : (
            <ul className="plain-list">{d.family.map((c) => <li key={c.id}><Link to={`/admin/users/${c.id}`}>{c.name || c.email}</Link><span className="muted small">{c.can_control === false ? "view only" : "can control"}</span></li>)}</ul>
          )) : (!d.created_accounts.length ? <Empty>None.</Empty> : (
            <ul className="plain-list">
              {d.created_accounts.map((c) => <li key={c.id}><Link to={`/admin/users/${c.id}`}>{c.name || c.email}</Link><RoleBadge role={c.role} />{!c.is_active && <span className="muted small">disabled</span>}</li>)}
              {d.created_total > d.created_accounts.length && <li className="muted small">and {d.created_total - d.created_accounts.length} more</li>}
            </ul>
          ))}
        </section>
      </div>

      <section className="card table-scroll">
        <div className="card-head"><h2>History</h2><Link to={`/admin/audit?actor_id=${u.id}`}>Everything they did</Link></div>
        {!d.history.length ? <Empty>Nothing recorded yet.</Empty> : (
          <Paged rows={d.history} noun="entries">{(rows) => (
<table className="admin-table">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Result</th></tr></thead>
            <tbody>{rows.map((e) => (
              <tr key={e.id}>
                <td>{fmtTime(e.at)}</td><td>{e.actor_name || "—"}{e.actor_role && <> <RoleBadge role={e.actor_role} /></>}</td>
                <td><div className="cell-main">{e.action}</div>{e.summary && <div className="cell-sub">{e.summary}</div>}</td>
                <td>{e.ok ? <span className="ok-text">Done</span> : <span className="warn-text">Refused ({e.status})</span>}</td>
              </tr>
            ))}</tbody>
          </table>
)}</Paged>
        )}
      </section>
    </div>
  );
}
