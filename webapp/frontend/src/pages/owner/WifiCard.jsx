// Owner dashboard: which Wi-Fi the controller is on, and a safe way to give it a new one (the router's new name or
// password). The controller keeps its old Wi-Fi saved and moves to the new one by itself when the old one isn't
// there, so a wrong password can't lock it out.
import { useState } from "react";
import { api } from "../../api.js";
import { Msg } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { useT } from "../../i18n/index.js";

const signal = (rssi) => (!rssi ? 0 : rssi > -55 ? 4 : rssi > -65 ? 3 : rssi > -75 ? 2 : 1);

export default function WifiCard({ deviceId, wifi, online, rssi, reload, canControl = true }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ ssid: "", password: "" });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if (!wifi) return null;
  const { connected_to: on, spare, supported, change } = wifi;
  const bars = online ? signal(rssi) : 0;

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api(`/api/devices/${deviceId}/wifi`, { method: "POST", body: { ssid: f.ssid, password: f.password } });
      setF({ ssid: "", password: "" }); setOpen(false); setShow(false);
      await reload();
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  async function forget() {
    setBusy(true); setMsg(null);
    try { await api(`/api/devices/${deviceId}/wifi`, { method: "DELETE" }); await reload(); }
    catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  return (
    <section className="card wifi-card">
      <div className="card-head"><h2><Icon name="wifi" size={18} /> {t("Controller Wi-Fi")}</h2></div>

      <div className="wifi-now">
        <span className="sig" title={online ? `Signal ${rssi} dBm` : "Controller offline"}>
          {[1, 2, 3, 4].map((i) => <i key={i} className={i <= bars ? "on" : ""} style={{ height: 4 + i * 3 }} />)}
        </span>
        <div>
          {on && online ? <><strong>{on}</strong><div className="muted small">{t("The controller is connected to this Wi-Fi.")}</div></>
            : !online ? <><strong>{t("Controller offline")}</strong><div className="muted small">{t("It can't reach the internet right now")}{on ? <>, {t("last on")} <strong>{on}</strong></> : ""}.</div></>
            : <><strong>{t("Connected")}</strong><div className="muted small">{t("This controller's software doesn't show the Wi-Fi name.")}</div></>}
        </div>
      </div>

      {change && (
        <div className={`sync ${change.state === "failed" ? "bad" : change.joined || change.state === "saved" ? "ok" : "waiting"} wifi-change`}>
          {change.state === "failed" ? <>✗ {t("The controller didn't take it:")} {change.result || t("try again")}</>
            : change.joined ? <>✓ {t("Now using")} <strong>{change.ssid}</strong></>
            : change.state === "saved" ? <>✓ {t("Saved. It will switch to {name} by itself when the old Wi-Fi is gone.", { name: change.ssid })}</>
            : <>⏳ {online ? t("Sending to the controller…") : t("The controller is offline. It gets this as soon as it's back on Wi-Fi.")}</>}
        </div>
      )}
      {spare && <div className="wifi-spare small">{t("Backup network saved:")} <strong>{spare}</strong> <button type="button" className="link-btn" onClick={forget} disabled={busy || !canControl}>{t("Remove")}</button></div>}

      {!supported ? (
        <div className="muted small wifi-note">{t("To change the Wi-Fi from here, your controller needs a software update. Ask your technician to update it.")}</div>
      ) : !open ? (
        <button type="button" className="ghost wifi-open" disabled={!canControl} onClick={() => { setOpen(true); setMsg(null); }}><Icon name="refresh" size={16} /> {t("Change Wi-Fi")}</button>
      ) : (
        <form className="wifi-form" onSubmit={save}>
          <p className="muted small">{t("Type the Wi-Fi your router uses (or will use) from now on. The controller keeps the old Wi-Fi too and switches by itself, so a wrong password can't lock it out.")}</p>
          <label>{t("New Wi-Fi name")}
            <input value={f.ssid} onChange={(e) => setF({ ...f, ssid: e.target.value })} maxLength={32} required autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={t("Exactly as it appears, capitals matter")} />
          </label>
          <label>{t("Wi-Fi password")}
            <span className="wifi-pass">
              <input type={show ? "text" : "password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} maxLength={63} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={t("At least 8 characters")} />
              <button type="button" className="link-btn" onClick={() => setShow(!show)}>{show ? t("Hide") : t("Show")}</button>
            </span>
          </label>
          <Msg msg={msg} />
          <div className="row">
            <button type="submit" disabled={busy || !f.ssid.trim()}>{busy ? t("Sending…") : t("Save new Wi-Fi")}</button>
            <button type="button" className="ghost" onClick={() => { setOpen(false); setMsg(null); }}>{t("Cancel")}</button>
          </div>
        </form>
      )}
      {!open && <Msg msg={msg} />}

      <details className="safety wifi-help">
        <summary className="small">{t("My Wi-Fi already changed and the controller is offline")}</summary>
        <ul className="small muted">
          <li>{t("The controller can only hear this app through Wi-Fi, so the app can't reach it until it joins a network.")}</li>
          <li>{t("If you saved the new Wi-Fi here before changing the router, it joins the new one by itself within about a minute.")}</li>
          <li>{t("If not, ask your technician to set the new Wi-Fi on the controller (USB cable). The motor keeps running on its own and follows its saved levels in the meantime.")}</li>
        </ul>
      </details>
    </section>
  );
}
