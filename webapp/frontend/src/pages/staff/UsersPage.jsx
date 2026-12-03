// Technician: "My users". Supporter: "All users". Create, search, open, disable.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import UserCards from "./UserCards.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import Icon from "../../components/Icon.jsx";
import { Pager, usePaged } from "../../components/Pager.jsx";

export default function UsersPage() {
  const { user } = useAuth();
  const [owners, reload] = useLoad("/api/users?role=owner");
  const [devices] = useLoad("/api/devices", 15000);
  const [q, setQ] = useState("");
  const [view, setView] = useState("cards");
  const [showForm, setShowForm] = useState(false);
  const s = q.trim().toLowerCase();
  const shown = owners?.filter((o) => !s || `${o.name} ${o.email} ${o.phone} ${o.address}`.toLowerCase().includes(s)
    || devices?.some((d) => d.owner_id === o.id && d.device_id.toLowerCase().includes(s)));
  const pg = usePaged(shown);                      // 10 users a page
  useEffect(() => { pg.setPage(1); }, [s]);        // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack">
      <PageHead title={user.role === "technician" ? "My users" : "All users"} sub="Open a user to see their devices, change levels, reset their password or disable them.">
        <button onClick={() => setShowForm(!showForm)}>{showForm ? "Close" : "+ Create user"}</button>
      </PageHead>
      {showForm && <CreateOwner onDone={(o) => { reload(); setShowForm(false); return o; }} />}
      <div className="row wrap">
        <input type="search" placeholder="Search name, email, phone or device ID" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 380 }} />
        <div className="seg">
          <button className={view === "cards" ? "active" : ""} onClick={() => setView("cards")}>Cards</button>
          <button className={view === "table" ? "active" : ""} onClick={() => setView("table")}>Table</button>
        </div>
      </div>
      {view === "cards" ? <UserCards owners={shown && pg.pageRows} devices={devices} emptyText={s ? "No match." : undefined} /> : (
        <section className="card table-scroll">
          {!shown ? <div className="muted">Loading…</div> : (
            <table>
              <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Devices</th><th>Created</th><th /></tr></thead>
              <tbody>
                {pg.pageRows.map((o) => (
                  <tr key={o.id} className={o.is_active ? "" : "disabled"}>
                    <td>{o.name || "—"}</td><td>{o.email}</td><td>{o.phone || "—"}</td>
                    <td>{devices ? devices.filter((d) => d.owner_id === o.id).length : "—"}</td>
                    <td>{fmtTime(o.created_at)}</td>
                    <td className="row">
                      <Link to={`${o.id}`}>Open</Link>
                      <ConfirmButton question={`Delete ${o.name || o.email}?`} detail="Login, requests and schedules are deleted; devices go back to unassigned."
                        onConfirm={async () => { await api(`/api/users/${o.id}`, { method: "DELETE" }); reload(); }}>Delete</ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      <Pager p={pg} noun="users" />
    </div>
  );
}

// Where this device is right now (GPS if it has one, else Wi-Fi / network), as a street address.
// The address lookup (OpenStreetMap Nominatim) gets only the coordinates; if it fails we keep the coordinates.
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't tell where you are."));
    navigator.geolocation.getCurrentPosition(resolve, (e) => reject(new Error(
      e.code === 1 ? "Location is blocked. Allow it for this site (the lock icon next to the address bar), then try again."
        : e.code === 3 ? "Took too long to find you. Go near a window or turn on Wi-Fi, then try again."
        : "Couldn't find your location.")), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

async function addressAt(lat, lon) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lon}`,
    { headers: { "Accept-Language": "en" } });
  if (!r.ok) throw new Error("lookup failed");
  const d = await r.json();
  return d.display_name || "";
}

export function CreateOwner({ onDone, compact = false }) {
  const empty = { name: "", email: "", password: "", phone: "", address: "" };
  const [f, setF] = useState(empty);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState(null);

  // Email check: a 6-digit code is emailed to the address and typed in before the account can be created
  const [need] = useLoad("/api/users/email-verification");
  const required = !!need?.required;
  const validEmail = /^\S+@\S+\.\S+$/.test(f.email.trim());
  const [step, setStep] = useState("idle");          // idle -> sent -> verified
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);               // seconds until a new code may be asked for
  const [vmsg, setVmsg] = useState(null);
  const [vbusy, setVbusy] = useState(false);
  const [otp, setOtp] = useState("");                // "" | "checking" | "wrong": the result shown next to the code box
  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const setEmail = (e) => {                          // another address needs its own code
    setF({ ...f, email: e.target.value });
    if (step !== "idle" || vmsg) { setStep("idle"); setCode(""); setVmsg(null); setWait(0); setOtp(""); }
  };

  async function sendCode() {
    setVbusy(true); setVmsg(null); setOtp("");
    try {
      const r = await api("/api/users/email-code", { method: "POST", body: { email: f.email } });
      setStep("sent"); setCode(""); setWait(30);
      setVmsg({ ok: true, text: `Code sent from ${need?.sender || "the system email"}. It works for ${r.minutes} minutes. Check the spam folder if it doesn't arrive.` });
    } catch (e) { setVmsg({ ok: false, text: e.message }); }
    setVbusy(false);
  }

  // Typing the 6th digit checks the code at once: a tick (verified) or a cross (wrong)
  async function onCode(e) {
    const v = e.target.value.replace(/\D/g, "").slice(0, 6);
    setCode(v); setOtp("");
    if (v.length < 6) return;
    setOtp("checking");
    try {
      await api("/api/users/verify-email", { method: "POST", body: { email: f.email, code: v } });
      setStep("verified"); setOtp(""); setVmsg(null);
    } catch { setOtp("wrong"); }
  }

  async function useMyLocation() {
    setLocating(true); setLocNote(null);
    try {
      const { coords } = await getPosition();
      const lat = coords.latitude.toFixed(6), lon = coords.longitude.toFixed(6);
      let text = "", found = true;
      try { text = await addressAt(lat, lon); } catch { found = false; }
      const where = `${lat}, ${lon}`;
      setF((cur) => ({ ...cur, address: (text ? `${text} (${where})` : where).slice(0, 300) }));
      const acc = Math.round(coords.accuracy);
      setLocNote({ ok: true, t: `Location found (accurate to about ${acc} m)${found ? "" : ". The street name couldn't be looked up, so the coordinates were used"}.${acc > 200 ? " This laptop has no GPS, so it's a rough spot. Check the address before saving." : ""}` });
    } catch (e) { setLocNote({ ok: false, t: e.message }); }
    setLocating(false);
  }

  async function create(e) {
    e.preventDefault();
    if (required && step !== "verified") return setMsg({ ok: false, text: "Verify the email first: press Verify next to the email, then type the 6-digit code." });
    const r = await attempt(() => api("/api/users", { method: "POST", body: { ...f, role: "owner" } }),
      `User ${f.email} created. Give them this email and password for the User / Owner login.`, setMsg);
    if (r) { setF(empty); setStep("idle"); setCode(""); setVmsg(null); setWait(0); setOtp(""); onDone?.(r); }
  }

  return (
    <section className={compact ? "" : "card"}>
      {!compact && <h2>Create and register user</h2>}
      <form className="grid-form" onSubmit={create}>
        <label>Name<input value={f.name} onChange={set("name")} required /></label>
        <>
          <label>Email ID
            <span className="verify-box">
              <input type="email" value={f.email} onChange={setEmail} required />
              {required && step === "verified" && <span className="verify-state ok" title="Email verified"><Icon name="check" size={15} /> Verified</span>}
              {required && step !== "verified" && validEmail && (
                <button type="button" className="verify-btn" onClick={sendCode} disabled={vbusy || wait > 0}>
                  {vbusy ? "Sending…" : step === "sent" ? (wait > 0 ? `Resend ${wait}s` : "Resend") : "Verify"}
                </button>
              )}
            </span>
          </label>
          {required && step !== "verified" && (step === "sent" || vmsg) && (
            <div className="span-all email-cell">
              {step === "sent" && (
                <div className="otp-row">
                  <input className="otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter 6-digit code" aria-label="6-digit code" autoFocus
                    value={code} onChange={onCode} />
                  {otp === "checking" && <span className="otp-mark muted">Checking…</span>}
                  {otp === "wrong" && <span className="otp-mark bad" role="alert">✗ Wrong code, try again</span>}
                </div>
              )}
              {vmsg && <div className={`small ${vmsg.ok ? "muted" : "warn-text"}`}>{vmsg.text}</div>}
            </div>
          )}
        </>
        <label>Password<input type="text" value={f.password} onChange={set("password")} minLength={6} required autoComplete="off" /></label>
        <label>Phone<input value={f.phone} onChange={set("phone")} /></label>
        <label className="span2">Address<input value={f.address} onChange={set("address")} maxLength={300} /></label>
        <div className="span2 row" style={{ alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="ghost" onClick={useMyLocation} disabled={locating}>
            <Icon name="target" size={16} /> {locating ? "Finding where you are…" : "Use my current location"}
          </button>
          {locNote && <span className={`small ${locNote.ok ? "ok-text" : "warn-text"}`}>{locNote.t}</span>}
        </div>
        <div><button type="submit" disabled={required && step !== "verified"}>Create user</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}
