// A printable record of one installation, to hand to the customer ("Print / Save as PDF" in the browser).
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../../auth.jsx";
import { fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { tankName } from "../../lib/tanks.js";

const blank = (v) => v == null || v === "";
const dash = (v) => (blank(v) ? "—" : v);

function Row({ label, children, missing }) {
  return <div className="rec-row"><dt>{label}</dt><dd className={missing ? "rec-missing" : ""}>{children}</dd></div>;
}

function Card({ icon, title, children }) {
  return (
    <section className="rec-card">
      <h3><Icon name={icon} size={16} /> {title}</h3>
      <dl>{children}</dl>
    </section>
  );
}

function Stat({ label, value, unit, hint }) {
  const none = blank(value);
  return (
    <div className="rec-stat">
      <small>{label}</small>
      <strong>{none ? "—" : value}{!none && unit && <span>{unit}</span>}</strong>
      {hint && <em>{hint}</em>}
    </div>
  );
}

export default function InstallRecord() {
  const { controller } = useParams();
  const { user } = useAuth();
  const [r, , error] = useLoad(`/api/devices/${controller}/record`);
  if (error) return <div className="card">{error} <Link to={`/${user.role}`}>Back</Link></div>;
  if (!r) return <div className="muted">Loading…</div>;
  const c = r.controller;
  const lv = c.levels || {};
  const tech = r.technician;
  const hasPos = c.lat != null && c.lon != null;
  const mapLink = hasPos ? `https://www.google.com/maps?q=${c.lat},${c.lon}` : "";
  return (
    <div className="stack">
      <div className="row no-print">
        <button type="button" className="ghost" onClick={() => history.back()}><Icon name="back" size={16} /> Back</button>
        <div className="grow" />
        {["technician", "admin", "developer"].includes(user?.role) && (
          <Link className="btn ghost" to={`/${user.role}/stickers?ids=${[c.device_id, ...(r.sensors || []).map((x) => x.device_id)].join(",")}`}><Icon name="qr" size={16} /> QR stickers</Link>
        )}
        <button onClick={() => window.print()}><Icon name="save" size={16} /> Print / Save as PDF</button>
      </div>

      <article className="record card">
        <header className="rec-banner">
          <div className="rec-title">
            <span className="rec-logo"><Icon name="drop" size={26} /></span>
            <div>
              <h1>Installation record</h1>
              <p>JALOTA</p>
            </div>
          </div>
          <div className="rec-id">
            <small>Controller ID</small>
            <strong className="mono">{c.device_id}</strong>
            <small>Printed {fmtTime(r.generated_at)}</small>
          </div>
        </header>

        <div className="rec-cards">
          <Card icon="user" title="Customer">
            <Row label="Name">{dash(r.owner?.name)}</Row>
            <Row label="Phone">{r.owner?.phone ? <a href={`tel:${r.owner.phone}`}>{r.owner.phone}</a> : "—"}</Row>
            <Row label="Email">{dash(r.owner?.email)}</Row>
            <Row label="Address">{dash(r.owner?.address)}</Row>
          </Card>

          <Card icon="wrench" title="Installed by">
            <Row label="Technician">{dash(tech?.name)}</Row>
            <Row label="Phone" missing={!tech?.phone}>
              {tech?.phone ? <a href={`tel:${tech.phone}`}>{tech.phone}</a> : "Not added yet (add it under Profile)"}
            </Row>
            <Row label="Email">{dash(tech?.email)}</Row>
            <Row label="Installed on">{c.installed_at ? fmtTime(c.installed_at) : "—"}</Row>
          </Card>

          <Card icon="target" title="Site">
            <Row label="Place">{dash(c.location)}</Row>
            <Row label="Address" missing={!c.place}>{c.place || "Not found. Set the position on the technician page."}</Row>
            <Row label="Position">{hasPos ? <>{c.lat}, {c.lon} <a className="no-print" href={mapLink} target="_blank" rel="noreferrer">Open map ↗</a></> : "—"}</Row>
          </Card>
        </div>

        <h2 className="rec-h">Motor controller</h2>
        <div className="rec-stats">
          <Stat label="Software" value={c.fw} />
          <Stat label="Motor" value={c.motor_type} />
          <Stat label="Motor power" value={c.motor_hp} unit=" HP" />
          <Stat label="Network ID" value={c.network_id} />
          <Stat label="Motor starts below" value={lv.low} unit=" %" />
          <Stat label="Motor stops at" value={lv.high} unit=" %" />
          <Stat label="Ground tank minimum" value={lv.gmin} unit=" %" hint="never pumps below this" />
          <Stat label="Longest single run" value={lv.maxrun} unit=" min" />
          <Stat label="Rest between starts" value={lv.minoff} unit=" min" />
        </div>

        <h2 className="rec-h">Sensors</h2>
        <div className="rec-table-wrap">
          <table className="rec-table">
            <thead><tr><th>Device ID</th><th>Measures</th><th>Tank height</th><th>Sensor offset</th><th>Tank size</th><th>Software</th></tr></thead>
            <tbody>
              {r.sensors.map((s) => (
                <tr key={s.device_id}>
                  <td className="mono">{s.device_id}</td>
                  <td>{tankName(s.tank_type, s.label)}</td>
                  <td>{s.height_cm ? `${s.height_cm} cm` : "—"}</td>
                  <td>{s.offset_cm ? `${s.offset_cm} cm` : "—"}</td>
                  <td>{s.capacity_l ? `${s.capacity_l} L` : "—"}</td>
                  <td>{dash(s.fw)}</td>
                </tr>
              ))}
              {!r.sensors.length && <tr><td colSpan={6} className="muted">No sensors linked.</td></tr>}
            </tbody>
          </table>
        </div>

        <footer className="rec-foot">
          <p className="small muted">Keep this record. If something stops working, call your technician{tech?.phone ? ` on ${tech.phone}` : ""} and give the controller ID above.</p>
          <div className="record-sign"><span>Technician's signature</span><span>Customer's signature</span></div>
        </footer>
      </article>
    </div>
  );
}
