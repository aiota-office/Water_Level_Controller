// Profile → Two-step login: turn on the 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator,
// Authy ...) after the password. Setup shows a QR code, asks for the first code, then shows 8 recovery codes once.
import { useState } from "react";
import { api, saveFile } from "../api.js";
import { useAuth } from "../auth.jsx";
import { Msg, attempt, fmtTime, useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";
import QrCode from "./QrCode.jsx";

export default function TwoStepCard() {
  const { refreshUser } = useAuth();
  const [st, reload] = useLoad("/api/auth/two-step");
  const [setup, setSetup] = useState(null);       // { secret, uri } while turning on
  const [codes, setCodes] = useState(null);       // the recovery codes, shown once
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [mode, setMode] = useState("");           // "off" | "codes": asking for the password
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!st) return null;

  async function start() {
    const r = await attempt(() => api("/api/auth/two-step/setup", { method: "POST" }), "", setMsg);
    if (r) { setSetup(r); setMsg(null); }
  }
  async function enable(e) {
    e.preventDefault();
    setBusy(true);
    const r = await attempt(() => api("/api/auth/two-step/enable", { method: "POST", body: { code } }), "Two-step login is on.", setMsg);
    setBusy(false);
    if (r) { setCodes(r.recovery_codes); setSetup(null); setCode(""); reload(); refreshUser?.(); }
  }
  async function withPassword(e) {
    e.preventDefault();
    setBusy(true);
    if (mode === "off") {
      const r = await attempt(() => api("/api/auth/two-step/disable", { method: "POST", body: { password: pw } }), "Two-step login is off.", setMsg);
      if (r) { setMode(""); setCodes(null); reload(); refreshUser?.(); }
    } else {
      const r = await attempt(() => api("/api/auth/two-step/recovery-codes", { method: "POST", body: { password: pw } }), "New recovery codes made. The old ones don't work any more.", setMsg);
      if (r) { setCodes(r.recovery_codes); setMode(""); reload(); }
    }
    setPw("");
    setBusy(false);
  }
  const download = () => saveFile("jalota-recovery-codes.txt", `JALOTA recovery codes\nEach works once, when you can't use your authenticator app.\n\n${codes.join("\n")}\n`, "text/plain");

  return (
    <section className="card ts-card">
      <div className="card-head">
        <h2><Icon name="shield" size={18} /> Two-step login</h2>
        <span className={`pill ${st.on ? "pill-ok" : ""}`}>{st.on ? "On" : "Off"}</span>
      </div>
      {!st.on && !setup && !codes && (
        <>
          <p className="muted small">After your password, JALOTA asks for a 6-digit code from an app on your phone. Even if someone learns your password, they can't log in without your phone. Recommended for admins and developers.</p>
          <div><button type="button" onClick={start}>Turn on two-step login</button></div>
        </>
      )}
      {setup && (
        <form className="ts-setup" onSubmit={enable}>
          <ol className="small">
            <li>Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or Authy).</li>
            <li>In the app, add an account and scan this code.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <div className="ts-qr">
            <QrCode text={setup.uri} size={176} level="M" title="QR code for your authenticator app" />
            <div className="small"><div className="muted">Can't scan? Type this key into the app:</div><code className="ts-key">{setup.secret.match(/.{1,4}/g).join(" ")}</code></div>
          </div>
          <div className="row wrap">
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} placeholder="6-digit code" value={code}
              onChange={(e) => setCode(e.target.value)} required aria-label="Code from the app" autoFocus />
            <button type="submit" disabled={busy || code.replace(/\D/g, "").length !== 6}>Confirm and turn on</button>
            <button type="button" className="ghost" onClick={() => { setSetup(null); setCode(""); setMsg(null); }}>Cancel</button>
          </div>
        </form>
      )}
      {codes && (
        <div className="ts-codes">
          <p><strong>Save these recovery codes now.</strong> They are shown only once. Each one works one time if you lose your phone.</p>
          <ul>{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
          <div className="row wrap">
            <button type="button" className="ghost" onClick={download}><Icon name="download" size={16} /> Save as a file</button>
            <button type="button" onClick={() => setCodes(null)}>I have saved them</button>
          </div>
        </div>
      )}
      {st.on && !codes && (
        <>
          <p className="muted small">On since {fmtTime(st.since)} · {st.recovery_left} recovery code{st.recovery_left === 1 ? "" : "s"} left.</p>
          {mode ? (
            <form className="inline-form" onSubmit={withPassword}>
              <input type="password" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="current-password" aria-label="Your password" autoFocus />
              <button type="submit" disabled={busy || !pw}>{mode === "off" ? "Turn off" : "Make new codes"}</button>
              <button type="button" className="ghost" onClick={() => { setMode(""); setPw(""); setMsg(null); }}>Cancel</button>
            </form>
          ) : (
            <div className="row wrap">
              <button type="button" className="ghost" onClick={() => setMode("codes")}>New recovery codes</button>
              <button type="button" className="ghost" onClick={() => setMode("off")}>Turn off</button>
            </div>
          )}
        </>
      )}
      <Msg msg={msg} />
    </section>
  );
}
