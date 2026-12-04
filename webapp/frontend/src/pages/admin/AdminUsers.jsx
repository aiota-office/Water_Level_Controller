// Admin → People: every account of every role. Filter, search, open one, create one, export.
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";
import { CsvButton, Empty, Pager, RoleBadge, ago, usePaged } from "./kit.jsx";

const TABS = [["", "All"], ["owner", "Owners"], ["technician", "Technicians"], ["supporter", "Supporters"], ["developer", "Developers"], ["admin", "Admins"]];

export default function AdminUsers() {
  const [params, setParams] = useSearchParams();
  const role = params.get("role") || "";
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [showNew, setShowNew] = useState(params.get("new") === "1");
  const nav = useNavigate();
  const qs = new URLSearchParams({ ...(role && { role }), ...(q.trim() && { q: q.trim() }), ...(state && { state }) }).toString();
  const { user: me } = useAuth();
  const [editing, setEditing] = useState(null);      // the account being edited (a row of the list)
  const [note, setNote] = useState(null);
  const list = usePaged(`/api/admin/users${qs ? `?${qs}` : ""}`, 10);
  async function remove(u) {
    await api(`/api/admin/users/${u.id}`, { method: "DELETE" });
    setNote({ ok: true, text: `${u.name || u.email} was deleted.` });
    if (editing?.id === u.id) setEditing(null);
    list.reload();
  }
  const setRole = (r) => { const p = new URLSearchParams(params); r ? p.set("role", r) : p.delete("role"); p.delete("new"); setParams(p); };

  return (
    <div className="stack admin-page">
      <PageHead title="People" sub="Every account of every login. Open one to change it, reset its password, sign it out or see what they see.">
        <CsvButton name="jalota-people.csv" rows={list.items} columns={[
          ["Name", (u) => u.name], ["Email", (u) => u.email], ["Role", (u) => u.role], ["Phone", (u) => u.phone],
          ["Active", (u) => (u.is_active ? "yes" : "no")], ["Last active", (u) => u.last_active || ""], ["Devices", (u) => u.devices ?? ""],
          ["Open requests", (u) => u.open_requests ?? ""], ["Created by", (u) => u.created_by], ["Created", (u) => u.created_at]]} />
        <button type="button" onClick={() => setShowNew(!showNew)}><Icon name="plus" size={16} /> {showNew ? "Close" : "Create account"}</button>
      </PageHead>

      {showNew && <CreateAccount defaultRole={role || "technician"} onDone={(u) => { setShowNew(false); nav(`/admin/users/${u.id}`); }} />}

      {editing && <EditAccount key={editing.id} u={editing} onClose={() => setEditing(null)} onSaved={(msg) => { setNote({ ok: true, text: msg }); setEditing(null); list.reload(); }} />}
      <Msg msg={note} />

      <div className="filters">
        <div className="seg" role="tablist">
          {TABS.map(([v, l]) => <button key={v} role="tab" aria-selected={role === v} className={role === v ? "active" : ""} onClick={() => setRole(v)}>{l}</button>)}
        </div>
        <label className="search-box"><Icon name="search" size={16} />
          <input type="search" placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
        </label>
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label="Account status">
          <option value="">Active and disabled</option><option value="active">Active only</option><option value="disabled">Disabled only</option>
        </select>
      </div>

      <section className="card table-scroll">
        {list.error && <div className="warn-text">{list.error}</div>}
        {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <Empty>No account matches.</Empty> : (
          <table className="admin-table">
            <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last active</th><th>Devices</th><th>Open requests</th><th>Created by</th><th>Actions</th></tr></thead>
            <tbody>
              {list.items.map((u) => (
                <tr key={u.id} className={`clickable${u.is_active ? "" : " disabled"}`} onClick={() => nav(`/admin/users/${u.id}`)}>
                  <td><div className="cell-main">{u.name || "—"}</div><div className="cell-sub">{u.email}</div></td>
                  <td><RoleBadge role={u.role} />{u.parent_id && <span className="muted small"> family</span>}</td>
                  <td>{u.is_active ? <span className="dot on">Active</span> : <span className="dot off">Disabled</span>}</td>
                  <td title={fmtTime(u.last_active)}>{ago(u.last_active)}</td>
                  <td>{u.devices ?? "—"}</td>
                  <td>{u.open_requests ?? "—"}</td>
                  <td className="muted">{u.created_by || "—"}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      <Link to={`/admin/users/${u.id}`}>Open</Link>
                      <button type="button" className="ghost small-btn" onClick={() => setEditing(u)}><Icon name="edit" size={14} /> Edit</button>
                      {u.id !== me.id && (
                        <ConfirmButton question={`Delete ${u.name || u.email}?`}
                          detail={u.role === "owner" ? "Their login, requests and schedules are deleted; their devices go back to stock. This can't be undone."
                            : "Only possible when nothing in the system points at this account. Otherwise disable it from Edit."}
                          onConfirm={() => remove(u)}><Icon name="trash" size={14} /> Delete</ConfirmButton>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager {...list} />
      </section>
    </div>
  );
}

export function CreateAccount({ defaultRole = "technician", onDone }) {
  const [f, setF] = useState({ name: "", email: "", password: "", phone: "", address: "", role: defaultRole, technician_id: "" });
  const [msg, setMsg] = useState(null);
  const [techs] = useLoad("/api/admin/users?role=technician&state=active&limit=500");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    if (f.role === "owner" && !f.technician_id) return setMsg({ ok: false, text: "Choose the technician who looks after this owner." });
    const body = { ...f, technician_id: f.role === "owner" ? Number(f.technician_id) : null };
    const u = await attempt(() => api("/api/admin/users", { method: "POST", body }), `${ROLES[f.role].label} account created for ${f.email}.`, setMsg);
    if (u) onDone?.(u);
  }
  return (
    <section className="card">
      <h2>Create an account</h2>
      <form className="grid-form" onSubmit={submit}>
        <label>Role
          <select value={f.role} onChange={set("role")}>
            {["owner", "technician", "supporter", "developer", "admin"].map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
          </select>
        </label>
        {f.role === "owner" && (
          <label>Looked after by
            <select value={f.technician_id} onChange={set("technician_id")} required>
              <option value="">Choose a technician</option>
              {(techs || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
            </select>
          </label>
        )}
        <label>Name<input value={f.name} onChange={set("name")} required /></label>
        <label>Email<input type="email" value={f.email} onChange={set("email")} required /></label>
        <label>Password<input type="text" value={f.password} onChange={set("password")} minLength={6} required autoComplete="off" /></label>
        <label>Phone<input value={f.phone} onChange={set("phone")} /></label>
        <label className="span2">Address<input value={f.address} onChange={set("address")} maxLength={300} /></label>
        <div className="span2 muted small">
          {f.role === "admin" ? "An admin can do everything, including making other admins. Give this only to people who run the service."
            : `They log in on the ${ROLES[f.role].label} login with this email and password.`}
        </div>
        <div><button type="submit">Create account</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}

// Edit one account from the list: details, role (staff only), enable / disable. More (password, sign-out) is on its page.
const STAFF = ["admin", "developer", "technician", "supporter"];
export function EditAccount({ u, onClose, onSaved }) {
  const { user: me } = useAuth();
  const [f, setF] = useState({ name: u.name || "", phone: u.phone || "", address: u.address || "", role: u.role, is_active: u.is_active });
  const [msg, setMsg] = useState(null);
  const isMe = u.id === me.id;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    const body = { name: f.name, phone: f.phone, address: f.address };
    if (f.role !== u.role) body.role = f.role;
    if (f.is_active !== u.is_active) body.is_active = f.is_active;
    const r = await attempt(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body }), "", setMsg);
    if (r) onSaved(`${f.name || u.email} was updated.`);
  }
  return (
    <section className="card">
      <div className="card-head"><h2>Edit {u.name || u.email}</h2><button type="button" className="ghost small-btn" onClick={onClose}>Close</button></div>
      <form className="grid-form" onSubmit={submit}>
        <label>Name<input value={f.name} onChange={set("name")} required /></label>
        <label>Email<input value={u.email} disabled title="The email is the login, so it can't be changed here" /></label>
        <label>Phone<input value={f.phone} onChange={set("phone")} /></label>
        {STAFF.includes(u.role) && !isMe ? (
          <label>Role
            <select value={f.role} onChange={set("role")}>
              {STAFF.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
            </select>
          </label>
        ) : <label>Role<input value={ROLES[u.role]?.label || u.role} disabled /></label>}
        <label className="span2">Address<input value={f.address} onChange={set("address")} maxLength={300} /></label>
        {!isMe && (
          <label className="span2 check-line"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Account is active (untick to stop them logging in)</label>
        )}
        {f.role !== u.role && <div className="span2 muted small">Changing the role signs them out everywhere; they log in on their new login.</div>}
        <div className="row"><button type="submit">Save changes</button><button type="button" className="ghost" onClick={onClose}>Cancel</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}
