// Admin → Settings: the home page figures, the pump size behind the estimates, and announcements.
import { useEffect, useState } from "react";
import { api } from "../../api.js";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";
import { Empty } from "./kit.jsx";

const AUDIENCE = ["owner", "technician", "supporter", "developer", "admin"];
const LEVEL = { info: "Information", warning: "Warning", critical: "Important" };

export default function AdminSettings() {
  const [s, reload, error] = useLoad("/api/admin/settings");
  useEffect(() => { if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, [s]);
  if (error && !s) return <div className="card warn-text">{error}</div>;
  if (!s) return <div className="muted">Loading…</div>;
  return (
    <div className="stack admin-page">
      <PageHead title="Settings" sub="What the public home page shows, how the reports estimate water and electricity, and messages to the logins." />
      <Figures s={s} reload={reload} />
      <Contact s={s} reload={reload} />
      <Pump s={s} reload={reload} />
      <Announcements />
    </div>
  );
}

function Figures({ s, reload }) {
  const [f, setF] = useState(s.figures);
  const [msg, setMsg] = useState(null);
  const set = (k, num) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : num ? Number(e.target.value) : e.target.value });
  const installs = f.installations_auto ? s.installed_now : f.installations;
  async function save(e) {
    e.preventDefault();
    await attempt(() => api("/api/admin/settings", { method: "PUT", body: { figures: f } }), "Saved. The home page shows these numbers now.", setMsg);
    reload();
  }
  return (
    <section className="card">
      <h2><Icon name="home" size={18} /> Home page figures</h2>
      <p className="muted small">{s.figures_saved ? "The home page shows the numbers saved here." : "Not saved yet: the home page still shows its built-in sample figures."}</p>
      <form className="grid-form" onSubmit={save}>
        <label className="admin-check span2"><input type="checkbox" checked={f.installations_auto} onChange={set("installations_auto")} /> Count installations by themselves (now {s.installed_now})</label>
        {!f.installations_auto && <label>Installations<input type="number" min="0" value={f.installations} onChange={set("installations", true)} /></label>}
        <label>Water saved (million litres)<input type="number" min="0" step="0.1" value={f.water_million_litres} onChange={set("water_million_litres", true)} /></label>
        <label>Energy saved (kWh)<input type="number" min="0" value={f.energy_kwh} onChange={set("energy_kwh", true)} /></label>
        <label className="admin-check span2"><input type="checkbox" checked={f.sample} onChange={set("sample")} /> Show the "Sample figures" tag (untick once the numbers are real)</label>
        <div className="figures-preview span2" aria-label="Preview">
          <div><small>Installations</small><strong>{Number(installs || 0).toLocaleString("en-IN")}+</strong></div>
          <div><small>Water saved</small><strong>{Number(f.water_million_litres || 0).toFixed(1)}</strong><span>million litres</span></div>
          <div><small>Energy saved</small><strong>{Number(f.energy_kwh || 0).toLocaleString("en-IN")}</strong><span>kWh</span></div>
          {f.sample && <em>Sample figures</em>}
        </div>
        <div><button type="submit">Save figures</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}

// The company's contact details, shown in the footer of the home page and the policy pages
function Contact({ s, reload }) {
  const [c, setC] = useState(s.contact);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setC({ ...c, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  async function save(e) {
    e.preventDefault();
    if (c.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())) return setMsg({ ok: false, text: "That email address doesn't look right." });
    await attempt(() => api("/api/admin/settings", { method: "PUT", body: { contact: { ...c, phone: c.phone.trim(), whatsapp: c.whatsapp.trim(), email: c.email.trim(), address: c.address.trim(), hours: c.hours.trim() } } }),
      "Saved. The footer of the home page shows these now.", setMsg);
    reload();
  }
  return (
    <section className="card" id="contact">
      <h2><Icon name="phone" size={18} /> Contact details</h2>
      <p className="muted small">Shown in the footer of the home page, next to the question form. Leave a line empty to hide it.</p>
      <form className="grid-form" onSubmit={save}>
        <label>Phone number<input type="tel" value={c.phone} onChange={set("phone")} maxLength={30} placeholder="+91 98765 43210" /></label>
        <label>WhatsApp number (optional)<input type="tel" value={c.whatsapp} onChange={set("whatsapp")} maxLength={30} placeholder="+91 98765 43210" /></label>
        <label>Email<input type="email" value={c.email} onChange={set("email")} maxLength={200} placeholder="hello@example.com" /></label>
        <label>Opening hours<input value={c.hours} onChange={set("hours")} maxLength={120} placeholder="Mon to Sat, 9 am to 6 pm" /></label>
        <label className="span2">Address<textarea rows={3} value={c.address} onChange={set("address")} maxLength={400} placeholder="Office name, street, area, city, state, PIN" /></label>
        <label className="admin-check span2"><input type="checkbox" checked={c.notify_enquiries} onChange={set("notify_enquiries")} /> Email me each new enquiry (needs the email above, and email set up on the server)</label>
        <div><button type="submit">Save contact details</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}

function Pump({ s, reload }) {
  const [p, setP] = useState(s.pump);
  const [msg, setMsg] = useState(null);
  async function save(e) {
    e.preventDefault();
    await attempt(() => api("/api/admin/settings", { method: "PUT", body: { pump: { power_kw: Number(p.power_kw), flow_lph: Number(p.flow_lph) } } }), "Saved", setMsg);
    reload();
  }
  return (
    <section className="card">
      <h2><Icon name="gauge" size={18} /> Pump for the estimates</h2>
      <p className="muted small">Reports turn the motors' running hours into water pumped and electricity used with a typical pump. Use the size most of your sites have.</p>
      <form className="grid-form" onSubmit={save}>
        <label>Pump power (kW)<input type="number" min="0.1" max="100" step="0.05" value={p.power_kw} onChange={(e) => setP({ ...p, power_kw: e.target.value })} required /></label>
        <label>Water per hour (litres)<input type="number" min="1" step="50" value={p.flow_lph} onChange={(e) => setP({ ...p, flow_lph: e.target.value })} required /></label>
        <div className="span2 muted small">A 1 HP pump is about 0.75 kW and moves roughly 1,000 to 2,000 litres an hour, depending on the height it lifts the water.</div>
        <div><button type="submit">Save</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}

function Announcements() {
  const [list, reload] = useLoad("/api/admin/announcements");
  const empty = { text: "", level: "info", roles: [], ends_at: "" };
  const [f, setF] = useState(empty);
  const [msg, setMsg] = useState(null);
  const toggleRole = (r) => setF({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x) => x !== r) : [...f.roles, r] });
  async function post(e) {
    e.preventDefault();
    const body = { ...f, ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null };
    const r = await attempt(() => api("/api/admin/announcements", { method: "POST", body }), "Posted. It shows at the top of their pages.", setMsg);
    if (r) { setF(empty); reload(); }
  }
  const flip = (a) => api(`/api/admin/announcements/${a.id}`, { method: "PATCH", body: { text: a.text, level: a.level, roles: a.roles, ends_at: a.ends_at, active: !a.active } }).then(reload);
  const now = Date.now();
  return (
    <section className="card" id="announcements">
      <h2><Icon name="megaphone" size={18} /> Announcements</h2>
      <p className="muted small">A message at the top of every page of the logins you choose: planned maintenance, a new feature, a known problem.</p>
      <form className="grid-form" onSubmit={post}>
        <label className="span2">Message<textarea rows={2} maxLength={400} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} required minLength={3}
          placeholder="The app will be down for maintenance on Sunday from 2 to 3 am." /></label>
        <label>Kind<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}>
          {Object.entries(LEVEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Stop showing on (optional)<input type="datetime-local" value={f.ends_at} onChange={(e) => setF({ ...f, ends_at: e.target.value })} /></label>
        <fieldset className="span2 role-picks">
          <legend>Show to</legend>
          {AUDIENCE.map((r) => <label key={r} className="admin-check"><input type="checkbox" checked={f.roles.includes(r)} onChange={() => toggleRole(r)} /> {ROLES[r].label}</label>)}
          <span className="muted small">{f.roles.length ? "" : "Nothing ticked = everyone"}</span>
        </fieldset>
        <div><button type="submit">Post announcement</button></div>
      </form>
      <Msg msg={msg} />
      <h3>Posted</h3>
      {!list ? <div className="muted">Loading…</div> : !list.length ? <Empty>No announcements yet.</Empty> : (
        <ul className="ann-list">
          {list.map((a) => {
            const over = a.ends_at && new Date(a.ends_at).getTime() < now;
            return (
              <li key={a.id} className={`ann ann-${a.level}${a.active && !over ? "" : " off"}`}>
                <div className="ann-text">{a.text}
                  <small className="muted">{LEVEL[a.level]} · to {a.roles.length ? a.roles.map((r) => ROLES[r]?.short || r).join(", ") : "everyone"} · posted {fmtTime(a.created_at)}
                    {a.ends_at && ` · until ${fmtTime(a.ends_at)}`}{over ? " · over" : !a.active ? " · hidden" : " · showing"}</small></div>
                <div className="row">
                  {!over && <button type="button" className="ghost" onClick={() => flip(a)}>{a.active ? "Hide" : "Show"}</button>}
                  <ConfirmButton question="Delete this announcement?" onConfirm={() => api(`/api/admin/announcements/${a.id}`, { method: "DELETE" }).then(reload)}>Delete</ConfirmButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
