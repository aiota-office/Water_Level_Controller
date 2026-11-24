// Live view of one controller for the configure panel: where its link to this web app breaks, and what its
// relays are doing. Over USB it re-reads the board every few seconds; over Wi-Fi it shows the last report.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import { statusFromServer, statusFromUsb, usbLink } from "../../lib/usbLink.js";
import { fmtTime } from "../common.jsx";
import Icon from "../Icon.jsx";
import { MOTOR_TYPES, supportsMotorType } from "./MotorConnection.jsx";

export function useLiveBoard(d, dev, active) {
  const [usbLive, setUsbLive] = useState(null);
  const [err, setErr] = useState("");
  const busy = useRef(false);

  useEffect(() => {
    if (!active || d.mode !== "usb") return undefined;
    let stop = false;
    async function read() {
      if (busy.current) return;
      busy.current = true;
      try {
        let j = await usbLink.status();
        if (stop) return;
        if (j.deviceId && j.deviceId.toUpperCase() !== dev.device_id) j = (await usbLink.findBoard(dev.device_id)) || j;
        if (stop) return;
        if (j.deviceId && j.deviceId.toUpperCase() !== dev.device_id) {
          setErr(`The board on USB is ${j.deviceId}, not ${dev.device_id}.`);
          setUsbLive(null);
        } else {
          setErr("");
          setUsbLive(statusFromUsb(j));
          api(`/api/devices/${dev.device_id}/usb-status`, { method: "POST", body: j }).catch(() => {});
        }
      } catch (e) {
        if (!stop) setErr(e.message);
      } finally {
        busy.current = false;
      }
    }
    read();
    const t = setInterval(read, 6000);
    return () => { stop = true; clearInterval(t); };
  }, [active, d.mode, dev.device_id]);

  const live = d.mode === "usb" ? usbLive : statusFromServer(dev);
  return { live, err, usb: d.mode === "usb" };
}

// This PC's address on the controller's own network (same first three numbers of the IP)
// PubSubClient state codes the controller reports in its JSON
const MQTT_STATE = {
  [-4]: "The broker didn't answer in time. Check the address and port.",
  [-3]: "The connection dropped. It retries every 30 s.",
  [-2]: "The controller can't reach the broker. Check the address and port, and that the broker accepts connections from the controller's network.",
  2: "The broker refused this device ID.",
  4: "Wrong MQTT user name or password.",
  5: "The broker says this login isn't allowed. Check the MQTT user name and password.",
};

export function bestServerUrl(urls, boardIp) {
  if (!urls?.length) return "";
  const net = (boardIp || "").split(".").slice(0, 3).join(".");
  return (net && urls.find((u) => u.includes(`//${net}.`))) || urls[0];
}

const FIREWALL_CMD = 'New-NetFirewallRule -DisplayName "Water Level Controller (port 8000)" -Direction Inbound -Protocol TCP -LocalPort 8000 -Profile Private -Action Allow';

function httpProblem(code, url) {
  if (code === 401) return { text: "This web app rejected the controller's key.", fix: "Press “Write link” to give it a new key." };
  if (code === 404) return { text: `${url} answered, but it isn't this web app.`, fix: "Check the address." };
  if (code === -11) return { text: `The controller reached ${url} but got no answer in time.`, fix: "Check the backend is running on this PC." };
  if (code < 0) {
    return {
      text: `The controller can't open a connection to ${url}.`,
      fix: "Usually Windows Firewall on this PC is blocking port 8000 (or the backend isn't running, or the address is wrong).",
      firewall: true,
    };
  }
  return { text: `${url} answered with error ${code}.`, fix: "Check the backend's log." };
}

function Step({ state, title, children }) {
  const mark = state === "ok" ? "✓" : state === "bad" ? "✗" : state === "wait" ? "…" : "–";
  return (
    <li className={`link-step ${state}`}>
      <span className="link-mark">{mark}</span>
      <div className="grow"><strong>{title}</strong>{children && <div className="small">{children}</div>}</div>
    </li>
  );
}

export function LiveLink({ live, err, usb, devOnline, lastSeen, best, onUseAddress }) {
  const [copied, setCopied] = useState(false);
  if (err) return <div className="msg error">{err}</div>;
  if (!live) return <div className="muted small">{usb ? <><span className="spinner sm" /> Reading the board…</> : "No report from this controller yet."}</div>;

  // Over Wi-Fi the report itself proves the whole chain works
  if (live.via === "wifi" && devOnline) {
    return <ul className="link-steps"><Step state="ok" title="Reporting to this web app">Last report {fmtTime(lastSeen)}. Wi-Fi, address and key all work.</Step></ul>;
  }
  const w = live.wifi || {};
  const s = live.server || {};
  const wifiOk = !!w.connected;
  const q = live.mqtt || {};
  if (q.host) {   // firmware 0.3.0+ with a broker set: the link runs over MQTT, not HTTP
    const up = wifiOk && !!q.connected;
    const got = up && s.key && s.lastCode === 200;
    return (
      <ul className="link-steps">
        <Step state={wifiOk ? "ok" : w.ssid ? "bad" : "skip"} title={wifiOk ? `Wi-Fi “${w.ssid}” connected` : w.ssid ? `Wi-Fi “${w.ssid}” not connected` : "No Wi-Fi set"}>
          {wifiOk ? <>Controller's IP {w.ip}{w.rssi ? ` · signal ${w.rssi} dBm` : ""}</> : "The MQTT link needs Wi-Fi first."}
        </Step>
        <Step state={s.key ? "ok" : "bad"} title={s.key ? "Server key set" : "No server key on the controller"}>
          {!s.key && "Press “Write MQTT link”: it makes a key and writes it with the broker address. The controller doesn't connect without a key."}
        </Step>
        <Step state={!wifiOk || !s.key ? "skip" : up ? "ok" : q.state === -1 || !q.state ? "wait" : "bad"} title={up ? `MQTT broker ${q.host} connected` : `MQTT broker ${q.host} not connected`}>
          {!up && wifiOk && s.key && (MQTT_STATE[q.state] || `The broker refused the connection (code ${q.state}).`)}
        </Step>
        <Step state={!up ? "skip" : got ? "ok" : s.lastCode === 401 ? "bad" : "wait"}
          title={got ? "Reports here over MQTT" : s.lastCode === 401 ? "This web app refused the server key" : "Waiting for this web app to answer"}>
          {got && <>Last answer{s.okAgoS >= 0 ? ` ${s.okAgoS} s ago` : ""}.</>}
          {up && !got && s.lastCode === 401 && "Press “Write MQTT link” to make and write a new key."}
          {up && !got && s.lastCode !== 401 && "The controller is on the broker but this web app hasn't answered. Check that the web app is connected to the same broker (MQTT_HOST in backend/.env)."}
        </Step>
      </ul>
    );
  }
  const reach = !s.url || !s.key || !wifiOk ? "skip" : s.lastCode === 200 ? "ok" : s.lastCode ? "bad" : "wait";
  const problem = reach === "bad" ? httpProblem(s.lastCode, s.url) : null;
  const wrongNet = s.url && best && s.url !== best && w.ip && !s.url.includes(`//${w.ip.split(".").slice(0, 3).join(".")}.`);

  return (
    <div className="stack-sm">
      <ul className="link-steps">
        <Step state={wifiOk ? "ok" : w.ssid ? "bad" : "skip"} title={wifiOk ? `Wi-Fi “${w.ssid}” connected` : w.ssid ? `Wi-Fi “${w.ssid}” not connected` : "No Wi-Fi set"}>
          {wifiOk ? <>Controller's IP {w.ip}{w.rssi ? ` · signal ${w.rssi} dBm` : ""}</>
            : w.ssid ? "Check the password, that the router has a 2.4 GHz network (the ESP32 can't use 5 GHz), and the distance. It retries by itself."
            : "Enter the Wi-Fi name and password on the left and send them."}
        </Step>
        <Step state={s.url ? (wrongNet ? "bad" : "ok") : "bad"} title={s.url ? `Web app address: ${s.url}` : "Web app address not set"}>
          {!s.url ? <>The controller doesn't know where this web app is. {best && <button className="small-btn" onClick={() => onUseAddress(best)}>Use {best}</button>}</>
            : wrongNet ? <>That's not on the controller's network ({w.ip}). This PC there is {best}. <button className="small-btn" onClick={() => onUseAddress(best)}>Use {best}</button></>
            : null}
        </Step>
        <Step state={s.key ? "ok" : "bad"} title={s.key ? "Server key set" : "No server key on the controller"}>
          {!s.key && "Press “Write link”: it makes a key and writes it with the address."}
        </Step>
        <Step state={reach} title={reach === "ok" ? "Reaching this PC" : reach === "bad" ? "Can't reach this PC" : reach === "wait" ? "Trying to reach this PC" : "Reaching this PC"}>
          {reach === "ok" && <>Last report OK{s.okAgoS >= 0 ? `, ${s.okAgoS} s ago` : ""}.</>}
          {reach === "wait" && "Waiting for its first report (every 30 s)."}
          {reach === "skip" && <span className="muted">Needs the steps above first.</span>}
          {problem && <>{problem.text} {problem.fix}</>}
        </Step>
        <Step state={reach === "ok" ? "ok" : reach === "wait" ? "wait" : "skip"}
          title={reach === "ok" ? "Reports here over Wi-Fi every 30 s" : "Reports here over Wi-Fi once the steps above are ✓"} />
      </ul>
      {problem?.firewall && (
        <div className="fix-box">
          <strong>Allow the controller through Windows Firewall (once, on this PC)</strong>
          <span className="small">Open PowerShell as administrator (Start, type PowerShell, right-click, Run as administrator), paste this and press Enter:</span>
          <code className="mono">{FIREWALL_CMD}</code>
          <div className="row">
            <button className="small-btn" onClick={async () => { try { await navigator.clipboard.writeText(FIREWALL_CMD); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ } }}>
              {copied ? "✓ Copied" : "Copy command"}</button>
            <span className="muted small">It opens port 8000 on private networks only. The controller retries every 30 s, so it turns ✓ by itself.</span>
          </div>
        </div>
      )}
    </div>
  );
}

// Relay 1 / Relay 2 and the motor, lit from the board's real state
export function LiveRelays({ live, err, usb, chosen, pulseMs, fw }) {
  const m = live?.motor || {};
  const boardType = (m.type || "").toLowerCase();
  const support = supportsMotorType(fw);
  const shownType = boardType || (support === false ? "direct" : chosen);
  const starter = shownType === "starter";
  const on = !!m.on;
  const r1 = starter ? { role: "START button", state: on ? "pressed to start" : "ready to press START" } : { role: shownType === "contactor" ? "Contactor coil" : "Motor", state: on ? "ON, holding the motor on" : "OFF" };
  const r2 = starter ? { role: "STOP button", state: on ? "ready to press STOP" : "pressed to stop" } : { role: "Spare", state: "not used" };
  return (
    <div className="live-relays">
      <div className="row wrap">
        <span className={`pill ${on ? "pill-resolved" : ""}`}>Motor {live ? (on ? "ON" : "OFF") : "—"}</span>
        <span className="muted small">
          {live ? <>On the controller now: <strong>{MOTOR_TYPES[shownType]?.title || shownType}</strong>{starter && m.pulseMs ? ` · press ${m.pulseMs} ms` : ""}</> : err || (usb ? "Reading the board…" : "No report yet")}
        </span>
      </div>
      <div className="relay-live-grid">
        <div className={`relay-live ${!starter && on ? "lit" : ""}`}>
          <span className="relay-num">1</span>
          <div><strong>Relay 1 · {r1.role}</strong><div className="small muted">{r1.state}</div></div>
          <span className="relay-led" />
        </div>
        <div className={`relay-live ${starter ? "" : "dim"}`}>
          <span className="relay-num">2</span>
          <div><strong>Relay 2 · {r2.role}</strong><div className="small muted">{r2.state}</div></div>
          <span className="relay-led" />
        </div>
        <div className={`motor-live ${on ? "on" : ""}`}><span className="fan" /><strong>{on ? "Running" : "Stopped"}</strong></div>
      </div>
      {fw && (
        <div className={`small ${support === false ? "warn" : "muted"}`}>
          Firmware {fw}: {support === false
            ? "Direct and Contactor work now. A starter kit needs firmware 0.2.1: ask the developer to re-flash this controller first."
            : "all three ways (Direct, Contactor, Starter kit) are supported."}
          {chosen !== shownType && live && !(support === false && chosen !== "starter") && <> You picked <strong>{MOTOR_TYPES[chosen]?.title}</strong>: press “Send motor setting” to apply it.</>}
        </div>
      )}
    </div>
  );
}
