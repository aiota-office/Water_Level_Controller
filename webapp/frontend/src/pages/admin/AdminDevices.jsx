// Admin → Devices: every controller and sensor, with status, firmware, owner and technician.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { CsvButton, Drawer, Empty, Pager, StatusDot, ago, usePaged } from "./kit.jsx";

const STATES = [["", "All"], ["online", "Online"], ["offline", "Offline"], ["stock", "In stock"]];

export default function AdminDevices() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [state, setState] = useState(params.get("state") || "");
  const [kind, setKind] = useState("");
  const [behind, setBehind] = useState(false);
  const [tech, setTech] = useState("");
  const [open, setOpen] = useState(null);
  const [techs] = useLoad("/api/admin/users?role=technician&limit=500");
  const qs = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(state && { state }), ...(kind && { kind }),
    ...(behind && { behind: "true" }), ...(tech && { technician_id: tech }) }).toString();
  const list = usePaged(`/api/admin/devices${qs ? `?${qs}` : ""}`, 50, 30000);

  return (
    <div className="stack admin-page">
      <PageHead title="Devices" sub="Every motor controller and sensor. Open one for its details, or to hand it to another technician.">
        <CsvButton name="jalota-devices.csv" rows={list.items} columns={[
          ["Device", (d) => d.device_id], ["Type", (d) => d.kind], ["Owner", (d) => d.owner], ["Technician", (d) => d.technician],
          ["Online", (d) => (d.online ? "yes" : "no")], ["Last seen", (d) => d.last_seen || ""], ["Firmware", (d) => d.fw_version],
          ["Current version", (d) => d.latest], ["Active alerts", (d) => d.alerts], ["Location", (d) => d.location]]} />
        <Link className="btn ghost" to="/admin/map"><Icon name="target" size={16} /> Map</Link>
        <Link className="btn ghost" to={`/admin/stickers${list.items?.length ? `?ids=${list.items.map((d) => d.device_id).join(",")}` : ""}`}><Icon name="qr" size={16} /> QR stickers</Link>
      </PageHead>

      <div className="filters">
        <div className="seg" role="tablist">
          {STATES.map(([v, l]) => <button key={v} role="tab" aria-selected={state === v} className={state === v ? "active" : ""} onClick={() => setState(v)}>{l}</button>)}
        </div>
        <label className="search-box"><Icon name="search" size={16} />
          <input type="search" placeholder="Device ID, owner, technician or place" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search devices" />
        </label>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Device type">
          <option value="">Controllers and sensors</option><option value="motor">Motor controllers</option><option value="sensor">Sensors</option>
        </select>
        <select value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Technician">
          <option value="">Any technician</option>
          {(techs || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
        </select>
        <label className="admin-check"><input type="checkbox" checked={behind} onChange={(e) => setBehind(e.target.checked)} /> Needs a firmware update</label>
      </div>

      <section className="card table-scroll">
        {list.error && <div className="warn-text">{list.error}</div>}
        {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <Empty>No device matches.</Empty> : (
          <table className="admin-table">
            <thead><tr><th>Device</th><th>Status</th><th>Owner</th><th>Technician</th><th>Firmware</th><th>Alerts</th><th>Last seen</th></tr></thead>
            <tbody>
              {list.items.map((d) => (
                <tr key={d.device_id} className="clickable" onClick={() => setOpen(d)}>
                  <td><div className="cell-main mono">{d.device_id}</div><div className="cell-sub">{d.kind === "motor" ? "Controller" : `Sensor${d.tank_type ? (d.tank_type === "O" ? " · overhead" : " · ground") : ""}`}</div></td>
                  <td>{d.owner_id ? <StatusDot ok={d.online} /> : <span className="pill">In stock</span>}</td>
                  <td>{d.owner || "—"}</td>
                  <td>{d.technician || "—"}</td>
                  <td>{d.fw_version || "—"}{d.behind && <span className="pill pill-warn" title={`Current: ${d.latest}`}>update</span>}</td>
                  <td>{d.alerts ? <span className="pill pill-bad">{d.alerts}</span> : "—"}</td>
                  <td title={fmtTime(d.last_seen)}>{ago(d.last_seen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager {...list} />
      </section>

      {open && <DeviceDrawer d={open} techs={techs} onClose={() => setOpen(null)} onChanged={() => { list.reload(); setOpen(null); }} />}
    </div>
  );
}

function DeviceDrawer({ d, techs, onClose, onChanged }) {
  const [msg, setMsg] = useState(null);
  const [tech, setTech] = useState(d.technician_id || "");
  const [alerts] = useLoad(d.kind === "motor" ? `/api/alerts?controller=${encodeURIComponent(d.device_id)}&days=30&limit=6` : null);
  const mine = alerts || [];
  async function hand() {
    const r = await attempt(() => api(`/api/admin/devices/${d.device_id}`, { method: "PATCH", body: { technician_id: tech ? Number(tech) : null } }),
      "Technician changed", setMsg);
    if (r) setTimeout(onChanged, 600);
  }
  return (
    <Drawer title={d.device_id} onClose={onClose}>
      <dl className="facts">
        <dt>Type</dt><dd>{d.kind === "motor" ? "Motor controller" : "Sensor"}{d.motor_ctrl_id && ` (reports to ${d.motor_ctrl_id})`}</dd>
        <dt>Status</dt><dd>{d.owner_id ? <StatusDot ok={d.online} /> : "In stock (no owner yet)"}</dd>
        <dt>Last seen</dt><dd>{fmtTime(d.last_seen)}</dd>
        <dt>Firmware</dt><dd>{d.fw_version || "—"}{d.latest && ` (current ${d.latest})`}</dd>
        <dt>Owner</dt><dd>{d.owner_id ? <Link to={`/admin/users/${d.owner_id}`}>{d.owner}</Link> : "—"}</dd>
        <dt>Place</dt><dd>{d.location || "—"}</dd>
        <dt>Installed</dt><dd>{fmtTime(d.installed_at)}</dd>
        <dt>Programmed</dt><dd>{fmtTime(d.programmed_at)}</dd>
      </dl>
      <div className="row wrap">
        {d.kind === "motor" && d.owner_id && <Link className="btn ghost" to={`/admin/record/${d.device_id}`}><Icon name="info" size={16} /> Installation record</Link>}
        {d.owner_id && <Link className="btn ghost" to={`/admin/site/${d.owner_id}`}><Icon name="home" size={16} /> Open site</Link>}
        <Link className="btn ghost" to={`/admin/stickers?ids=${d.device_id}`}><Icon name="qr" size={16} /> QR sticker</Link>
      </div>
      <h3>Technician</h3>
      <div className="row wrap">
        <select value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Technician">
          <option value="">Nobody</option>
          {(techs || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}{t.is_active ? "" : " (disabled)"}</option>)}
        </select>
        <button type="button" onClick={hand} disabled={String(tech) === String(d.technician_id || "")}>Hand over</button>
      </div>
      <Msg msg={msg} />
      {d.kind === "motor" && (
        <>
          <h3>Recent alerts</h3>
          {!alerts ? <div className="muted small">Loading…</div> : !mine.length ? <div className="muted small">None in 30 days.</div> : (
            <ul className="plain-list">{mine.map((a) => (
              <li key={a.id}><span className={`lvl lvl-${a.level}`} />{a.title}<span className="muted small">{fmtTime(a.started_at)}{a.active ? " · active" : ""}</span></li>
            ))}</ul>
          )}
        </>
      )}
    </Drawer>
  );
}
