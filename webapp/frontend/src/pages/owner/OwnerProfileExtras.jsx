// Owner's Profile page extras: summary email, family logins and language.
import { useState } from "react";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Msg, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { LANGS, setLang, useLang, useT } from "../../i18n/index.js";
import WifiCard from "./WifiCard.jsx";
import { ControllerPicker, NoController, useController } from "./useController.jsx";
import { useLive } from "./live.js";

export default function OwnerProfileExtras() {
  const { user } = useAuth();
  return (
    <>
      <WifiSection />
      <LanguageCard />
      {!user.parent_id && <SummaryCard />}
      {!user.parent_id && <FamilyCard />}
    </>
  );
}

// The controller's Wi-Fi: which network it is on, and the form to give it the router's new name and password
function WifiSection() {
  const { user } = useAuth();
  const ctl = useController();
  if (!ctl.devices) return null;
  if (!ctl.devices.length) return <NoController devices={ctl.devices} />;
  return (
    <>
      <ControllerPicker {...ctl} />
      {ctl.dev && <WifiFor key={ctl.dev.device_id} deviceId={ctl.dev.device_id} canControl={!(user.parent_id && user.can_control === false)} />}
    </>
  );
}

function WifiFor({ deviceId, canControl }) {
  const { data, reload } = useLive(deviceId, 10000);
  if (!data) return null;
  const dev = data.device;
  return <WifiCard deviceId={deviceId} wifi={data.wifi} online={!!dev.online} rssi={dev.status?.wifi_rssi} reload={reload} canControl={canControl} />;
}

function LanguageCard() {
  const t = useT();
  const lang = useLang();
  return (
    <section className="card">
      <h2><Icon name="chat" size={18} /> {t("Language")}</h2>
      <p className="muted small">{t("The owner's pages (dashboard, menus and buttons) are shown in this language.")}</p>
      <div className="seg">
        {LANGS.map((l) => <button key={l.code} className={lang === l.code ? "active" : ""} onClick={() => setLang(l.code)}>{l.label}</button>)}
      </div>
    </section>
  );
}

function SummaryCard() {
  const t = useT();
  const { user } = useAuth();
  const [mode, setMode] = useState(user.summary || "");
  const [msg, setMsg] = useState(null);
  async function change(v) {
    setMode(v); setMsg(null);
    try {
      await api("/api/me/summary", { method: "PUT", body: { mode: v || null } });
      setMsg({ ok: true, text: v ? t("Saved. The summary goes to {email} at about 8 pm.", { email: user.email }) : t("Summary email is off.") });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  return (
    <section className="card">
      <h2><Icon name="mail" size={18} /> {t("Summary email")}</h2>
      <p className="muted small">{t("A short email with the motor's run time, starts, problems, litres filled and electricity used.")}</p>
      <div className="seg">
        {[["", "Off"], ["daily", "Every day"], ["weekly", "Every Sunday"]].map(([v, label]) => (
          <button key={v} className={mode === v ? "active" : ""} onClick={() => change(v)}>{t(label)}</button>
        ))}
      </div>
      <Msg msg={msg} />
    </section>
  );
}

function FamilyCard() {
  const t = useT();
  const [list, reload] = useLoad("/api/family");
  const [f, setF] = useState({ name: "", email: "", password: "", can_control: false });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  async function add(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api("/api/family", { method: "POST", body: f });
      setF({ name: "", email: "", password: "", can_control: false });
      setMsg({ ok: true, text: t("Added. They log in with the User / Owner login using this email and password.") });
      await reload();
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }
  async function toggle(m) {
    try { await api(`/api/family/${m.id}`, { method: "PATCH", body: { can_control: !m.can_control } }); await reload(); } catch (err) { setMsg({ ok: false, text: err.message }); }
  }
  return (
    <section className="card">
      <h2><Icon name="users" size={18} /> {t("Family logins")}</h2>
      <p className="muted small">{t("Give a family member their own login to see your tanks, and optionally to use the buttons.")}</p>
      {list?.length > 0 && (
        <ul className="family-list">
          {list.map((m) => (
            <li key={m.id}>
              <span className="grow"><strong>{m.name || m.email}</strong><small className="muted"> {m.email}</small></span>
              <button type="button" className={`seg-pill ${m.can_control ? "on" : ""}`} onClick={() => toggle(m)}>{m.can_control ? t("Can control") : t("View only")}</button>
              <ConfirmButton question={t("Remove this login?")} yes={t("Yes, remove")} onConfirm={async () => { await api(`/api/family/${m.id}`, { method: "DELETE" }); reload(); }}>{t("Remove")}</ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      <form className="grid-form" onSubmit={add}>
        <label>{t("Name")}<input value={f.name} onChange={set("name")} maxLength={120} /></label>
        <label>{t("Email ID")}<input type="email" value={f.email} onChange={set("email")} required /></label>
        <label>{t("Password")}<input type="text" value={f.password} onChange={set("password")} minLength={6} required autoComplete="off" /></label>
        <label className="check"><input type="checkbox" checked={f.can_control} onChange={set("can_control")} /> {t("Can also use the Turn ON / OFF buttons")}</label>
        <div><button type="submit" disabled={busy}>{t("Add family login")}</button></div>
      </form>
      <Msg msg={msg} />
    </section>
  );
}
