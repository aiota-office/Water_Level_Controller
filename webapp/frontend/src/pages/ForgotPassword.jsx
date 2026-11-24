// "Forgot password" from a login page. With email set up on the server: a 6-digit code is emailed,
// then a new password is set here. Without email (owners): the owner's technician gets a request.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import Icon from "../components/Icon.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import LoginBackdrop from "../components/LoginBackdrop.jsx";
import { ROLES } from "../roles.js";

export default function ForgotPassword({ role }) {
  const r = ROLES[role];
  const [method, setMethod] = useState(null);
  const [step, setStep] = useState("email"); // email -> code (email method) | told (technician) -> done
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState({ next: "", again: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resentAt, setResentAt] = useState(0);
  useEffect(() => { api("/api/auth/reset-options").then((o) => setMethod(o.method)).catch(() => setMethod("technician")); }, []);

  async function ask(e) {
    e?.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await api("/api/auth/forgot", { method: "POST", body: { email } });
      setStep(res.method === "email" ? "code" : "told");
      setResentAt(Date.now());
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  async function reset(e) {
    e.preventDefault();
    if (pw.next !== pw.again) return setError("The two new passwords don't match.");
    setBusy(true); setError("");
    try {
      await api("/api/auth/reset", { method: "POST", body: { email, code, new_password: pw.next } });
      setStep("done");
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  return (
    <div className="login-wrap" style={{ "--role": r.color, "--role-2": r.color2 }}>
      <LoginBackdrop />
      <div className="card login">
        <div className="row">
          <Link to={`/${role}/login`} className="back-link"><Icon name="back" size={16} /> Back to login</Link>
          <div className="grow" />
          <ThemeToggle />
        </div>
        <div className="forgot-icon"><Icon name="lock" size={30} /></div>
        <h1 className="forgot-title">{step === "done" ? "Password changed" : "Forgot your password?"}</h1>

        {step === "email" && (
          <form className="stack-sm" onSubmit={ask}>
            <p className="muted small">
              {method === "email"
                ? "Enter the email you log in with. We'll email you a 6-digit code to set a new password."
                : "Enter the email you log in with. Your technician gets a request and sets a new password for you."}
            </p>
            <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" /></label>
            {error && <div className="msg error">{error}</div>}
            <button type="submit" className="role-btn" disabled={busy || !method}>{busy ? "Sending…" : method === "email" ? "Email me a code" : "Ask my technician"}</button>
          </form>
        )}

        {step === "code" && (
          <form className="stack-sm" onSubmit={reset}>
            <p className="muted small">If <strong>{email}</strong> has an account, a 6-digit code is on its way. It works for 15 minutes. Check the spam folder too.</p>
            <label>Code from the email
              <input className="code-input" inputMode="numeric" pattern="\d{6}" maxLength={6} value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus autoComplete="one-time-code" placeholder="••••••" />
            </label>
            <label>New password<input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required minLength={6} autoComplete="new-password" /></label>
            <label>New password again<input type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} required minLength={6} autoComplete="new-password" /></label>
            {pw.again && pw.again !== pw.next && <small className="pw-strength bad">Doesn't match</small>}
            {error && <div className="msg error">{error}</div>}
            <button type="submit" className="role-btn" disabled={busy || code.length !== 6 || pw.next.length < 6 || pw.next !== pw.again}>{busy ? "Saving…" : "Set new password"}</button>
            <button type="button" className="ghost" disabled={busy || Date.now() - resentAt < 30000} onClick={ask}>Send a new code</button>
          </form>
        )}

        {step === "told" && (
          <div className="stack-sm">
            <div className="msg ok">Request sent.</div>
            <p className="small">If <strong>{email}</strong> has an account, your technician now has a request to set a new password. They'll give it to you by phone or in person.</p>
            <p className="muted small">Need it faster? Call the technician who installed your system. After you log in, you can change the password in Profile.</p>
            <Link className="btn" to={`/${role}/login`}>Back to login</Link>
          </div>
        )}

        {step === "done" && (
          <div className="stack-sm">
            <div className="msg ok">Your password has been changed.</div>
            <Link className="btn role-btn" to={`/${role}/login`}>Log in with the new password</Link>
          </div>
        )}
      </div>
    </div>
  );
}
