// One login page per role (owner, technician, supporter, developer): a coloured side panel that shows what the
// role can do, and the sign-in form.
import Brand from "../components/Brand.jsx";
import Slogan from "../components/Slogan.jsx";
import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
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
  const { user, login, loginTwoStep } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const goTo = next && next.startsWith("/") && !next.startsWith("//") ? next : `/${role}`;   // e.g. back to a scanned QR sticker
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState("");        // set after a right password when two-step login is on
  const [code, setCode] = useState("");

  // "This is a technician account. Use the Technician login." -> offer a button straight to that login
  const wrongRole = (error.match(/This is an? (\w+) account/i) || [])[1]?.toLowerCase();
  const wrongRoleOk = wrongRole && ROLES[wrongRole] && wrongRole !== role ? wrongRole : "";

  if (user && user.role === role) return <Navigate to={goTo} replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (ticket) {
        await loginTwoStep(ticket, code);
      } else {
        const r = await login(email, password, role);
        if (r.twoStep) { setTicket(r.ticket); setCode(""); setBusy(false); return; }
      }
      nav(goTo);
    } catch (err) {
      setError(err.message);
      if (ticket && /took too long/i.test(err.message)) { setTicket(""); setPassword(""); }   // the ticket ran out: password again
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
          <Slogan variant="login" />
          <div className="role-chip">{r.label} login</div>
          <h1 className="lg-title">{WELCOME[role]}</h1>
          <p className="muted small lg-hint">{HINT[role]}</p>

          {!ticket ? (
            <>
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
            </>
          ) : (
            <>
              <label>Code from your authenticator app
                <span className="lg-input">
                  <Icon name="shield" size={18} />
                  <input value={code} onChange={(e) => setCode(e.target.value)} required autoFocus autoComplete="one-time-code" inputMode="text"
                    maxLength={20} placeholder="6-digit code" aria-describedby="lg-code-help" />
                </span>
              </label>
              <p className="muted small" id="lg-code-help">Open the app on your phone and type the newest 6-digit code. Lost your phone? Type one of your recovery codes instead.</p>
              <button type="button" className="forgot-link small lg-linkbtn" onClick={() => { setTicket(""); setCode(""); setError(""); }}>Use a different account</button>
            </>
          )}
          {error && (
            <div className="msg error" role="alert">
              {error}
              {wrongRoleOk && (
                <Link to={`/${wrongRoleOk}/login`} className="lg-wrong-role">Go to the {ROLES[wrongRoleOk].short} login <Icon name="next" size={14} /></Link>
              )}
            </div>
          )}
          <button type="submit" className={`lg-submit ${busy ? "busy" : ""}`} disabled={busy}>
            {busy ? <><span className="lg-spin" aria-hidden="true" /> Signing in…</> : ticket ? <>Confirm and log in <Icon name="next" size={16} /></> : <>Log in as {r.short} <Icon name="next" size={16} /></>}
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
