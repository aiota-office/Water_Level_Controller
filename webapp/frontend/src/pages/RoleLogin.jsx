// One login page per role (owner, technician, supporter, developer): a coloured side panel that shows what the
// role can do, and the sign-in form.
import Brand from "../components/Brand.jsx";
import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import Icon from "../components/Icon.jsx";
import LoginBackdrop from "../components/LoginBackdrop.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { ROLE_ORDER, ROLES } from "../roles.js";

const HINT = {
  owner: "Use the email ID and password your technician gave you.",
  technician: "Your account is made by the developer.",
  supporter: "Your account is made by the developer.",
  developer: "Developer account from the server's settings (ADMIN_EMAIL).",
  admin: "Admin accounts are made by another admin, or with create_admin.py on the server.",
};
const WELCOME = {
  owner: "Welcome home",
  technician: "Ready for the next install?",
  supporter: "Let's solve some cases",
  developer: "Let's build something",
  admin: "Run the whole service",
};
const ROLE_ICON = { owner: "home", technician: "plus", supporter: "inbox", developer: "chip", admin: "shield" };
const WAVE = "M0 50 Q150 0 300 50 T600 50 T900 50 T1200 50 V100 H0 Z";   // two repeats of one wave, so it can slide forever

export default function RoleLogin({ role }) {
  const r = ROLES[role];
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user && user.role === role) return <Navigate to={`/${role}`} replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email, password, role);
      nav(`/${role}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lg" style={{ "--role": r.color, "--role-2": r.color2 }}>
      <LoginBackdrop />
      <div className="lg-shell">
        <aside className="lg-side">
          <Link to="/" className="lg-back"><Icon name="back" size={16} /> All logins</Link>
          <div className="lg-hero">
            <div className="lg-orb" aria-hidden="true">
              <i className="o1" /><i className="o2" /><i className="o3" />
              <span className="lg-orb-icon"><Icon name={ROLE_ICON[role]} size={40} /></span>
            </div>
            <div className="lg-hero-text">
              <h2>{r.label}</h2>
              <p>{r.tagline}</p>
            </div>
          </div>
          {/* The pages this login opens. Not for the Admin: its 13 pages made the login page far too long. */}
          {role !== "admin" && (
            <ul className="lg-perks" aria-label={`What the ${r.short} login opens`}>
              {r.nav.filter((n) => n.to !== "profile").map((n, i) => (
                <li key={n.to} style={{ "--i": i }}><Icon name={n.icon} size={16} />{n.label}</li>
              ))}
            </ul>
          )}
          <svg className="lg-wave w1" viewBox="0 0 1200 100" preserveAspectRatio="none" aria-hidden="true"><path d={WAVE} /></svg>
          <svg className="lg-wave w2" viewBox="0 0 1200 100" preserveAspectRatio="none" aria-hidden="true"><path d={WAVE} /></svg>
        </aside>

        <form className="lg-form" onSubmit={submit}>
          <div className="lg-form-top">
            <Brand size="lg" />
            <ThemeToggle />
          </div>
          <div className="role-chip">{r.label} login</div>
          <h1 className="lg-title">{WELCOME[role]}</h1>
          <p className="muted small lg-hint">{HINT[role]}</p>

          <label>Email
            <span className="lg-input">
              <Icon name="mail" size={18} />
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" placeholder="you@example.com" />
            </span>
          </label>
          <label>Password
            <span className="lg-input">
              <Icon name="lock" size={18} />
              <input type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="Your password" />
              <button type="button" className="lg-eye" onClick={() => setShow(!show)} aria-pressed={show}>{show ? "Hide" : "Show"}</button>
            </span>
          </label>
          {error && <div className="msg error" role="alert">{error}</div>}
          <button type="submit" className={`lg-submit ${busy ? "busy" : ""}`} disabled={busy}>
            {busy ? <><span className="lg-spin" aria-hidden="true" /> Signing in…</> : <>Log in as {r.short} <Icon name="next" size={16} /></>}
          </button>
          {role === "owner" && <Link to={`/${role}/forgot`} className="forgot-link small">Forgot password?</Link>}

          <div className="lg-switch">
            <span>Other logins</span>
            {ROLE_ORDER.filter((x) => x !== role).map((x) => (
              <Link key={x} to={`/${x}/login`} style={{ "--c": ROLES[x].color }}><i />{ROLES[x].short}</Link>
            ))}
          </div>
        </form>
      </div>
    </div>
  );
}
