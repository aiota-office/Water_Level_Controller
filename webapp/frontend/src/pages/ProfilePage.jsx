import { useRef, useState } from "react";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import Avatar, { fileToAvatar } from "../components/Avatar.jsx";
import { Msg, PageHead, fmtTime, useLoad } from "../components/common.jsx";
import Icon from "../components/Icon.jsx";
import { ROLES } from "../roles.js";
import OwnerProfileExtras from "./owner/OwnerProfileExtras.jsx";
import { InstallCard } from "../components/InstallApp.jsx";
import UpdateCard from "../components/UpdateCard.jsx";
import TwoStepCard from "../components/TwoStepCard.jsx";

function useRoleStats(role) {
  const [builds] = useLoad(role === "developer" ? "/api/firmware/builds" : null);
  const [stats] = useLoad(role === "technician" ? "/api/stats" : null);
  const [devices] = useLoad(role === "technician" ? "/api/devices?kind=motor" : null);
  if (role === "developer") {
    return [
      { label: "Builds", value: builds ? builds.length : "—" },
      { label: "Boards flashed", value: builds ? builds.filter((b) => b.status === "uploaded").length : "—" },
    ];
  }
  if (role === "technician") {
    return [
      { label: "Users", value: stats?.accounts?.my_owners ?? "—" },
      { label: "Installations", value: devices ? devices.filter((d) => d.installed_at).length : "—" },
      { label: "Devices online", value: stats ? `${stats.devices.online}/${stats.devices.total}` : "—" },
    ];
  }
  return [];
}

export default function ProfilePage() {
  const { user, updateProfile } = useAuth();
  const [f, setF] = useState({ name: user.name || "", phone: user.phone || "", email: user.email || "" });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const file = useRef(null);
  const stats = useRoleStats(user.role);
  const dirty = f.name !== (user.name || "") || f.phone !== (user.phone || "") || f.email !== user.email;

  async function save(body, ok) {
    setBusy(true);
    try {
      const u = await updateProfile(body);
      setF({ name: u.name || "", phone: u.phone || "", email: u.email });
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function pickPhoto(e) {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    try {
      await save({ photo: await fileToAvatar(picked) }, "Photo updated");
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    }
  }

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="stack">
      <PageHead title="Profile" sub="Your name, contact details and photo, shown across the app." />
      <section className="card profile-card">
        <div className="profile-hero">
          <button className="avatar-edit" onClick={() => file.current?.click()} aria-label="Change photo" disabled={busy}>
            <Avatar user={user} size={132} ring />
            <span className="avatar-cam"><Icon name="camera" size={18} /></span>
          </button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pickPhoto} />
          <div className="profile-id">
            <h2>{user.name || "No name yet"}</h2>
            <div className="profile-contact">
              <span><Icon name="mail" size={15} /> {user.email}</span>
              {user.phone && <span><Icon name="phone" size={15} /> {user.phone}</span>}
            </div>
            <div className="row wrap">
              <span className="role-chip">{ROLES[user.role].label}</span>
              <span className="muted small">Member since {fmtTime(user.created_at)}</span>
            </div>
            <div className="row wrap">
              <button className="ghost" onClick={() => file.current?.click()} disabled={busy}><Icon name="camera" size={16} /> {user.photo ? "Change photo" : "Add photo"}</button>
              {user.photo && <button className="small-btn" onClick={() => save({ photo: "" }, "Photo removed")} disabled={busy}>Remove photo</button>}
            </div>
          </div>
          {stats.length > 0 && (
            <div className="profile-stats">
              {stats.map((s) => <div key={s.label}><strong>{s.value}</strong><span>{s.label}</span></div>)}
            </div>
          )}
        </div>
      </section>
      <UpdateCard />
      <InstallCard />
      <section className="card">
        <h2>Edit details</h2>
        <form className="grid-form" onSubmit={(e) => {
          e.preventDefault();
          save({ name: f.name, phone: f.phone, ...(f.email !== user.email ? { email: f.email } : {}) },
            f.email !== user.email ? "Profile saved. Log in with your new email from now on." : "Profile saved");
        }}>
          <label>Name<input value={f.name} onChange={set("name")} maxLength={120} required /></label>
          <label>Phone<input type="tel" value={f.phone} onChange={set("phone")} maxLength={30} placeholder="+91 98765 43210" /></label>
          <label>Email (your login)<input type="email" value={f.email} onChange={set("email")} maxLength={200} required /></label>
          <div className="row"><button type="submit" disabled={busy || !dirty}>Save</button>{dirty && <button type="button" className="ghost" onClick={() => setF({ name: user.name || "", phone: user.phone || "", email: user.email })}>Undo</button>}</div>
        </form>
        <Msg msg={msg} />
      </section>
      {user.role === "owner" && <OwnerProfileExtras />}
      <ChangePassword />
      <TwoStepCard />
    </div>
  );
}

// Change your own password: current one, then the new one twice
function ChangePassword() {
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const strength = !f.next ? null : f.next.length < 6 ? ["Too short (min 6)", "bad"]
    : f.next.length >= 10 && /\d/.test(f.next) && /[a-zA-Z]/.test(f.next) ? ["Strong", "ok"] : ["OK", "warn"];
  const mismatch = f.again && f.again !== f.next;

  async function submit(e) {
    e.preventDefault();
    if (f.next !== f.again) return setMsg({ ok: false, text: "The two new passwords don't match." });
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/auth/change-password", { method: "POST", body: { current_password: f.current, new_password: f.next } });
      setF({ current: "", next: "", again: "" });
      setMsg({ ok: true, text: "Password changed. Use the new one next time you log in." });
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  const type = show ? "text" : "password";
  return (
    <section className="card">
      <div className="card-head">
        <h2><Icon name="lock" size={18} /> Change password</h2>
        <label className="switch"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /><span />Show</label>
      </div>
      <form className="grid-form" onSubmit={submit}>
        <label>Current password<input type={type} value={f.current} onChange={set("current")} required autoComplete="current-password" /></label>
        <label>New password
          <input type={type} value={f.next} onChange={set("next")} required minLength={6} autoComplete="new-password" />
          {strength && <small className={`pw-strength ${strength[1]}`}>{strength[0]}</small>}
        </label>
        <label>New password again
          <input type={type} value={f.again} onChange={set("again")} required minLength={6} autoComplete="new-password" />
          {mismatch && <small className="pw-strength bad">Doesn't match</small>}
        </label>
        <div><button type="submit" disabled={busy || !f.current || f.next.length < 6 || f.next !== f.again}>{busy ? "Changing…" : "Change password"}</button></div>
      </form>
      <p className="muted small">Forgot your current password? Log out and use “Forgot password?” on the login page.</p>
      <Msg msg={msg} />
    </section>
  );
}
