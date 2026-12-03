// Admin → System health: server, database, data coming in, MQTT, email / SMS, disk. Make and download backups.
import { Fragment, useState } from "react";
import { api, apiBytes, saveFile } from "../../api.js";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { Empty, ago } from "./kit.jsx";

function Check({ ok, warn, title, children }) {
  const cls = ok ? "ok" : warn ? "warn" : "bad";
  return (
    <section className={`card hcheck hcheck-${cls}`}>
      <div className="health-head"><span className={`health-dot ${cls}`} /><h2>{title}</h2></div>
      {children}
    </section>
  );
}

export default function AdminHealth() {
  const [h, reload, error] = useLoad("/api/admin/health", 30000);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  if (error && !h) return <div className="card warn-text">{error}</div>;
  if (!h) return <div className="muted">Loading…</div>;
  const ing = h.ingest;
  const readingAge = ing.last_reading ? (Date.now() - new Date(ing.last_reading)) / 60000 : null;
  const channels = Object.entries(h.alerts.channels);

  async function backup() {
    setBusy(true);
    await attempt(() => api("/api/admin/backups", { method: "POST" }), "Backup made", setMsg);
    setBusy(false);
    reload();
  }
  async function download(name) {
    try { saveFile(name, await apiBytes(`/api/admin/backups/${encodeURIComponent(name)}`)); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  return (
    <div className="stack admin-page">
      <PageHead title="System health" sub="Is everything working? Green is fine, amber needs a look, red needs fixing." />
      <div className="health-grid">
        <Check ok title="Server">
          <dl className="facts">
            <dt>Version</dt><dd>API {h.server.version}</dd>
            <dt>Running for</dt><dd>{h.server.uptime_hours < 48 ? `${h.server.uptime_hours} h` : `${Math.round(h.server.uptime_hours / 24)} days`}</dd>
            <dt>Started</dt><dd>{fmtTime(h.server.started_at)}</dd>
            <dt>Python</dt><dd>{h.server.python}</dd>
          </dl>
        </Check>
        <Check ok={h.disk.free_gb > 5} warn={h.disk.free_gb > 1} title="Database and disk">
          <dl className="facts">
            <dt>Database</dt><dd>{h.database.kind === "sqlite" ? "SQLite (one file)" : h.database.kind}{h.database.size_mb != null && ` · ${h.database.size_mb} MB`}</dd>
            <dt>Disk free</dt><dd>{h.disk.free_gb} GB of {h.disk.total_gb} GB</dd>
            {Object.entries(h.database.counts).map(([k, v]) => <Fragment key={k}><dt>{k.replace(/_/g, " ")}</dt><dd>{Number(v).toLocaleString("en-IN")}</dd></Fragment>)}
          </dl>
        </Check>
        <Check ok={ing.controllers_installed === 0 || ing.controllers_reporting === ing.controllers_installed}
          warn={ing.controllers_reporting > 0} title="Data coming in">
          <dl className="facts">
            <dt>Controllers reporting</dt><dd>{ing.controllers_reporting} of {ing.controllers_installed}</dd>
            <dt>Last reading</dt><dd>{ing.last_reading ? `${ago(ing.last_reading)}${readingAge > 30 ? " (quiet)" : ""}` : "none yet"}</dd>
            <dt>Readings, last hour</dt><dd>{ing.readings_last_hour.toLocaleString("en-IN")}</dd>
            <dt>Readings, last day</dt><dd>{ing.readings_last_day.toLocaleString("en-IN")}</dd>
          </dl>
        </Check>
        <Check ok={!h.mqtt.enabled || h.mqtt.connected} warn={!h.mqtt.enabled} title="MQTT link">
          <dl className="facts">
            <dt>State</dt><dd>{!h.mqtt.enabled ? "Not used (controllers report over HTTP)" : h.mqtt.connected ? "Connected" : "Not connected"}</dd>
            {h.mqtt.host && <><dt>Broker</dt><dd>{h.mqtt.host}</dd></>}
            {h.mqtt.error && <><dt>Last error</dt><dd className="warn-text">{h.mqtt.error}</dd></>}
          </dl>
        </Check>
        <Check ok={channels.length > 0 && channels.every(([, v]) => v)} warn={channels.some(([, v]) => v)} title="Alert messages">
          {!channels.length ? <p className="muted">No channel is switched on, so alerts are only shown in the app.</p> : (
            <ul className="plain-list">{channels.map(([ch, ok]) => <li key={ch}><span className={`dot ${ok ? "on" : "off"}`}>{ch}</span><span className="muted small">{ok ? "set up" : "missing settings"}</span></li>)}</ul>
          )}
        </Check>
      </div>

      <section className="card" id="backups">
        <div className="card-head">
          <h2><Icon name="database" size={18} /> Backups</h2>
          {h.backups_supported && <button type="button" onClick={backup} disabled={busy}>{busy ? "Backing up…" : "Back up now"}</button>}
        </div>
        {!h.backups_supported ? <p className="muted">Backups from the app work with the SQLite database. With PostgreSQL, use pg_dump on the server.</p> : (
          <>
            <p className="muted small">A safe copy of the whole database, made while the app keeps running. The newest 10 are kept next to the database, in the backups folder. Download one now and then and keep it somewhere else too.</p>
            {!h.backups.length ? <Empty>No backup yet.</Empty> : (
              <ul className="plain-list">
                {h.backups.map((b) => (
                  <li key={b.name}><span className="mono">{b.name}</span><span className="muted small">{b.size_mb} MB · {ago(b.created_at)}</span>
                    <button type="button" className="ghost" onClick={() => download(b.name)}><Icon name="download" size={16} /> Download</button></li>
                ))}
              </ul>
            )}
          </>
        )}
        <Msg msg={msg} />
      </section>
    </div>
  );
}
