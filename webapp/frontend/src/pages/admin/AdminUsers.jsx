// Admin → People: every account of every role. Filter, search, open one, create one, export.
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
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
  const list = usePaged(`/api/admin/users${qs ? `?${qs}` : ""}`, 50);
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
            <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last active</th><th>Devices</th><th>Open requests</th><th>Created by</th><th /></tr></thead>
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
                  <td><Link to={`/admin/users/${u.id}`} onClick={(e) => e.stopPropagation()}>Open</Link></td>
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
