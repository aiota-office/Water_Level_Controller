// Admin → Firmware: the current version of each device type, who still runs an older one, and builds that went wrong.
import { Link } from "react-router-dom";
import { PageHead, fmtTime, useLoad } from "../../components/common.jsx";
import { CsvButton, Empty, Kpi, StatusDot } from "./kit.jsx";
import RolloutPanel from "../../components/RolloutPanel.jsx";
import { Paged } from "../../components/Pager.jsx";

const KIND = { motor: "Motor controller", sensor: "Sensor" };
const STEP = { sent: "sent", ota_sent: "sent", received: "received", downloading: "downloading", installed: "installed",
  confirmed: "confirmed", failed: "failed", rolled_back: "rolled back" };

export default function AdminFirmware() {
  const [f, , error] = useLoad("/api/admin/firmware", 60000);
  if (error && !f) return <div className="card warn-text">{error}</div>;
  if (!f) return <div className="muted">Loading…</div>;
  const problems = f.builds.filter((b) => b.problem);
  return (
    <div className="stack admin-page">
      <PageHead title="Firmware" sub="Developers build and send updates; here you see whether every device got them.">
        <CsvButton name="jalota-firmware-behind.csv" rows={f.behind} columns={[["Device", (d) => d.device_id], ["Type", (d) => d.kind],
          ["Running", (d) => d.fw_version], ["Owner", (d) => d.owner], ["Online", (d) => (d.online ? "yes" : "no")]]} />
      </PageHead>
      <RolloutPanel />
      <div className="kpis">
        {["motor", "sensor"].map((k) => (
          <Kpi key={k} icon="bolt" label={`Current ${KIND[k].toLowerCase()} version`} value={f.current[k]?.version || "—"}
            sub={f.current[k] ? `since ${fmtTime(f.current[k].since)}` : "none set in the firmware library"} />
        ))}
        <Kpi icon="refresh" label="Devices to update" value={f.behind_total} tone={f.behind_total ? "var(--warn)" : "var(--ok)"} />
        <Kpi icon="alert" label="Problem builds" value={problems.length} tone={problems.length ? "var(--danger)" : undefined} sub="failed, stuck or rolled back" />
      </div>

      <div className="admin-grid">
        <section className="card table-scroll">
          <h2>Versions in the field</h2>
          {!f.versions.length ? <Empty>No devices yet.</Empty> : (
            <Paged rows={f.versions} noun="versions">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Type</th><th>Version</th><th>Devices</th></tr></thead>
              <tbody>{rows.map((v) => (
                <tr key={`${v.kind}-${v.version}`}><td>{KIND[v.kind] || v.kind}</td>
                  <td>{v.version}{v.current && <span className="pill pill-ok">current</span>}</td><td>{v.count}</td></tr>
              ))}</tbody>
            </table>
)}</Paged>
          )}
        </section>
        <section className="card table-scroll">
          <h2>Still on an older version</h2>
          {!f.behind.length ? <Empty>Every device runs the current version.</Empty> : (
            <Paged rows={f.behind} noun="devices">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Device</th><th>Running</th><th>Status</th></tr></thead>
              <tbody>{rows.map((d) => (
                <tr key={d.device_id}><td><Link to={`/admin/devices?q=${d.device_id}`} className="mono">{d.device_id}</Link><div className="cell-sub">{d.owner || "in stock"}</div></td>
                  <td>{d.fw_version}</td><td><StatusDot ok={d.online} /></td></tr>
              ))}</tbody>
            </table>
)}</Paged>
          )}
          {f.behind_total > f.behind.length && <p className="muted small">Showing {f.behind.length} of {f.behind_total}.</p>}
        </section>
      </div>

      <section className="card table-scroll">
        <h2>Recent builds and updates</h2>
        {!f.builds.length ? <Empty>No builds yet.</Empty> : (
          <Paged rows={f.builds} noun="builds">{(rows) => (
<table className="admin-table">
            <thead><tr><th>When</th><th>Device</th><th>Version</th><th>Result</th><th>By</th></tr></thead>
            <tbody>{rows.map((b) => (
              <tr key={b.id} className={b.problem ? "row-bad" : ""}>
                <td>{fmtTime(b.updated_at)}</td><td className="mono">{b.device_id}</td><td>{b.fw_version || "—"}</td>
                <td>{b.status.replace(/_/g, " ")}{b.ota_step && <span className="muted small"> · over Wi-Fi: {STEP[b.ota_step] || b.ota_step}</span>}</td>
                <td>{b.by || "—"}</td>
              </tr>
            ))}</tbody>
          </table>
)}</Paged>
        )}
      </section>
    </div>
  );
}
