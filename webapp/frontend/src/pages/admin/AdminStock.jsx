// Admin → Hardware stock: boards made, waiting in stock, installed, and installed ones that have gone quiet.
import { Link } from "react-router-dom";
import { PageHead, fmtTime, useLoad } from "../../components/common.jsx";
import { CsvButton, Empty, Kpi, ago } from "./kit.jsx";
import { Paged } from "../../components/Pager.jsx";

const KIND = { motor: "Motor controllers", sensor: "Sensors" };

export default function AdminStock() {
  const [s, , error] = useLoad("/api/admin/stock", 60000);
  if (error && !s) return <div className="card warn-text">{error}</div>;
  if (!s) return <div className="muted">Loading…</div>;
  return (
    <div className="stack admin-page">
      <PageHead title="Hardware stock" sub="Boards the developers programmed, how many wait for a site, and installed ones that stopped reporting.">
        <CsvButton name="jalota-stock.csv" rows={s.in_stock} columns={[["Device", (d) => d.device_id], ["Type", (d) => d.kind],
          ["Firmware", (d) => d.fw_version], ["Programmed", (d) => d.programmed_at || ""], ["By", (d) => d.programmed_by]]} />
      </PageHead>
      {Object.entries(s.summary).map(([kind, x]) => (
        <section key={kind} className="card">
          <h2>{KIND[kind]}</h2>
          <div className="kpis compact">
            <Kpi label="Made" value={x.made} sub={`${x.total} registered`} />
            <Kpi label="In stock" value={x.in_stock} sub="ready to install" tone="var(--role)" />
            <Kpi label="Installed" value={x.installed} />
            <Kpi label="Never reported" value={x.never_reported} tone={x.never_reported ? "var(--warn)" : undefined} />
            <Kpi label="Quiet for 7+ days" value={x.quiet_7_days} tone={x.quiet_7_days ? "var(--danger)" : undefined} />
          </div>
        </section>
      ))}
      <div className="admin-grid">
        <section className="card table-scroll">
          <h2>In stock</h2>
          {!s.in_stock.length ? <Empty>Nothing in stock.</Empty> : (
            <Paged rows={s.in_stock} noun="devices">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Device</th><th>Firmware</th><th>Programmed</th></tr></thead>
              <tbody>{rows.map((d) => (
                <tr key={d.device_id}><td><span className="mono">{d.device_id}</span><div className="cell-sub">{d.kind === "motor" ? "Controller" : "Sensor"}</div></td>
                  <td>{d.fw_version || "—"}</td><td>{fmtTime(d.programmed_at)}{d.programmed_by && <div className="cell-sub">by {d.programmed_by}</div>}</td></tr>
              ))}</tbody>
            </table>
)}</Paged>
          )}
        </section>
        <section className="card table-scroll">
          <h2>Installed but quiet</h2>
          {!s.quiet.length ? <Empty>Every installed device reported in the last week.</Empty> : (
            <Paged rows={s.quiet} noun="devices">{(rows) => (
<table className="admin-table">
              <thead><tr><th>Device</th><th>Owner</th><th>Last seen</th></tr></thead>
              <tbody>{rows.map((d) => (
                <tr key={d.device_id}><td><Link to={`/admin/devices?q=${d.device_id}`} className="mono">{d.device_id}</Link>
                  <div className="cell-sub">{d.technician && `Technician ${d.technician}`}</div></td>
                  <td>{d.owner}</td><td>{ago(d.last_seen)}</td></tr>
              ))}</tbody>
            </table>
)}</Paged>
          )}
        </section>
      </div>
    </div>
  );
}
