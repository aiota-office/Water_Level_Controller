// How this page reaches the board over USB, shared by every USB button on the technician pages.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import { browserUsbOk, clearLog, useUsbLink } from "../../lib/usbLink.js";
import Icon from "../Icon.jsx";

export default function UsbBar({ compact = false }) {
  const link = useUsbLink();
  const [ports, setPorts] = useState(null);
  const [err, setErr] = useState("");

  async function refresh() {
    setErr("");
    try {
      const p = await api("/api/usb/ports");
      setPorts(p);
      if (p.length && !p.some((x) => x.port === link.port)) link.setPort((p.find((x) => x.usb) || p[0]).port);
    } catch (e) { setPorts([]); setErr(e.message); }
  }
  useEffect(() => { if (link.mode === "server") refresh(); }, [link.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const usbPorts = ports?.filter((p) => p.usb) || [];
  return (
    <div className={`usb-bar ${compact ? "compact" : ""}`}>
      <div className="usb-bar-row">
        <span className={`usb-led ${link.busy ? "busy" : link.mode === "browser" ? (link.connected ? "on" : "") : usbPorts.length ? "on" : ""}`} aria-hidden="true" />
        <div className="seg">
          <button className={link.mode === "server" ? "active" : ""} onClick={() => link.setMode("server")}><Icon name="usb" size={15} /> USB on this PC</button>
          <button className={link.mode === "browser" ? "active" : ""} onClick={() => link.setMode("browser")} disabled={!browserUsbOk()}
            title={browserUsbOk() ? "" : "Needs Chrome or Edge on a computer"}><Icon name="usb" size={15} /> USB in this browser</button>
        </div>
        {link.mode === "server" ? (
          <>
            <select value={link.port} onChange={(e) => link.setPort(e.target.value)} aria-label="USB port" className="usb-port">
              {!ports && <option>Looking for ports…</option>}
              {ports && !ports.length && <option value="">No ports found</option>}
              {ports?.map((p) => <option key={p.port} value={p.port}>{p.port}{p.label ? ` · ${p.label}` : ""}</option>)}
            </select>
            <button className="small-btn" onClick={refresh}>Refresh</button>
          </>
        ) : (
          <>
            <span className="muted small">{link.connected ? "Connected" : "You'll pick the port when you press a USB button"}</span>
            {link.connected && <button className="small-btn" onClick={() => link.disconnect()}>Disconnect</button>}
          </>
        )}
        {link.busy && <span className="usb-busy"><span className="spinner sm" /> Talking to the board…</span>}
      </div>
      {err && <div className="warn">{err}</div>}
      {!compact && link.mode === "server" && ports && !usbPorts.length && !err && (
        <div className="muted small">No USB board found on this PC. Plug it in with a data cable (not charge-only), install the CP210x or CH340 driver if needed, then press Refresh. If the board is plugged into a different computer, open the app there in Chrome or Edge and use “USB in this browser”.</div>
      )}
    </div>
  );
}

// The conversation with the board, newest at the bottom
export function UsbLog({ title = "USB log" }) {
  const link = useUsbLink();
  const box = useRef(null);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [link.log]);
  if (!link.log.length) return null;
  return (
    <details className="usb-log-wrap">
      <summary className="small">{title} ({link.log.length} lines) <button type="button" className="small-btn" onClick={(e) => { e.preventDefault(); clearLog(); }}>Clear</button></summary>
      <pre className="usb-log" ref={box}>{link.log.join("\n")}</pre>
    </details>
  );
}

// ✓ / ✗ list for the replies to a batch of commands
// The controller's short replies, in plain words
export function friendlyReply(cmd, reply) {
  const r = String(reply || "");
  if (/unknown key|unknown command/i.test(r)) return "This board's firmware doesn't know this setting yet (older firmware). Re-flash it with the latest version.";
  if (/stop the motor first/i.test(r)) return "Stop the motor first, then try again.";
  if (/^no reply/i.test(r)) return "No answer: check it's the right board and its firmware is running.";
  if (/STARTER mode: relay 1/i.test(r)) return "Starter kit: relay 1 would start the motor. Test with Motor ON / Motor OFF instead.";
  return r;
}

export function Results({ results }) {
  if (!results?.length) return null;
  return (
    <ul className="cmd-results">
      {results.map((r, i) => (
        <li key={i} className={r.ok ? "ok" : r.pending ? "pending" : "bad"}>
          <span className="cmd-mark">{r.ok ? "✓" : r.pending ? "…" : "✗"}</span>
          <code>{r.cmd}</code>
          <span className="cmd-reply">{r.ok || r.pending ? r.reply : friendlyReply(r.cmd, r.reply)}</span>
        </li>
      ))}
    </ul>
  );
}
