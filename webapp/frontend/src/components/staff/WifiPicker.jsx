// The Wi-Fi name box as a drop-down: open it and it lists the networks around this PC with their frequency
// (2.4 GHz / 5 GHz), signal and a lock. Pick one and the cursor jumps to the password box. You can still type
// a name yourself (a hidden network). The controller only works on 2.4 GHz.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import Icon from "../Icon.jsx";

function Bars({ pct }) {
  const n = pct >= 75 ? 4 : pct >= 50 ? 3 : pct >= 25 ? 2 : 1;
  return <span className="sig" title={`Signal ${pct}%`}>{[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} style={{ height: 4 + i * 3 }} />)}</span>;
}

export default function WifiField({ label, value, onChange, focusId, required, placeholder }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const box = useRef(null);

  async function scan() {
    setBusy(true); setErr("");
    try { setList((await api("/api/usb/wifi-scan")).networks); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }

  function show() {
    setOpen(true);
    if (!list && !busy) scan();
  }

  function pick(ssid) {
    onChange(ssid);
    setOpen(false);
    if (focusId) setTimeout(() => document.getElementById(focusId)?.focus(), 50);
  }

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  return (
    <label className="wifi-field" ref={box}>
      {label}
      <span className="wifi-field-box">
        <input value={value} onChange={(e) => onChange(e.target.value)} onFocus={show} onClick={show} required={required}
          placeholder={placeholder} role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
        <button type="button" className="wifi-field-btn" aria-label="Show nearby Wi-Fi networks" tabIndex={-1}
          onClick={(e) => { e.preventDefault(); open ? setOpen(false) : show(); }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none" }}><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {open && (
          <div className="wifi-menu" role="listbox" aria-label="Nearby Wi-Fi networks" onMouseDown={(e) => e.preventDefault()}>
            <div className="wifi-menu-head">
              <span className="muted small">{busy ? "Scanning…" : list ? `${list.length} network${list.length === 1 ? "" : "s"} nearby` : "Nearby networks"}</span>
              <button type="button" className="link-btn" onClick={scan} disabled={busy}><Icon name="refresh" size={14} /> Scan again</button>
            </div>
            {err && <div className="wifi-menu-note warn">{err}</div>}
            {list && !list.length && !err && <div className="wifi-menu-note">No networks found. Check that this PC's Wi-Fi is on.</div>}
            {(list || []).map((n) => (
              <button type="button" role="option" aria-selected={n.ssid === value} key={n.ssid} className={`wifi-opt ${n.ssid === value ? "on" : ""}`} onClick={() => pick(n.ssid)}>
                <Bars pct={n.signal} />
                <span className="grow ellipsis"><strong>{n.ssid}</strong></span>
                {n.secure && <Icon name="lock" size={14} />}
                {n.ghz24 && <span className="band ok">2.4 GHz</span>}
                {n.ghz5 && <span className={`band ${n.ghz24 ? "" : "warn"}`}>5 GHz</span>}
              </button>
            ))}
            <div className="wifi-menu-note small">The controller works on <strong>2.4 GHz only</strong>. A network shown only as 5 GHz may also have a 2.4 GHz side that this list misses. The list is what this PC sees.</div>
          </div>
        )}
      </span>
    </label>
  );
}
