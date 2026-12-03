// Admin → Reports: month by month, and per technician. Export to CSV.
import { useState } from "react";
import { Link } from "react-router-dom";
import { BarChart, PageHead, RangeTabs, useLoad } from "../../components/common.jsx";
import { CsvButton, Kpi, hoursText } from "./kit.jsx";
import { Paged } from "../../components/Pager.jsx";

const month = (m) => new Date(`${m}-01`).toLocaleDateString([], { month: "short", year: "2-digit" });
const n = (v) => (v == null ? "—" : Number(v).toLocaleString("en-IN"));

export default function AdminReports() {
  const [months, setMonths] = useState(12);
  const [r, , error] = useLoad(`/api/admin/reports?months=${months}`);
  return (
    <div className="stack admin-page">
      <PageHead title="Reports" sub="How the service is doing over time. Water and electricity are estimates from the motors' running hours.">
        <RangeTabs value={months} onChange={setMonths} options={[[3, "3 months"], [6, "6 months"], [12, "12 months"], [24, "24 months"]]} />
      </PageHead>
      {error && !r && <div className="card warn-text">{error}</div>}
      {!r ? <div className="muted">Loading…</div> : (
        <>
          <div className="kpis">
            <Kpi icon="home" label="Installations" value={n(r.totals.installations)} />
            <Kpi icon="inbox" label="Requests solved" value={n(r.totals.requests_resolved)} sub={`${n(r.totals.requests_opened)} raised`} />
            <Kpi icon="alert" label="Critical alerts" value={n(r.totals.alerts_critical)} sub={`${n(r.totals.alerts_warning)} warnings`} />
            <Kpi icon="clock" label="Motor running hours" value={n(r.totals.motor_hours)} />
            <Kpi icon="drop" label="Water pumped (est.)" value={`${n(r.totals.water_kl)} kL`} />
            <Kpi icon="bolt" label="Electricity (est.)" value={`${n(r.totals.energy_kwh)} kWh`}
              sub={<>pump {r.pump.power_kw} kW, {n(r.pump.flow_lph)} L/h · <Link to="/admin/settings">change</Link></>} />
          </div>
          <div className="admin-grid three">
            <section className="card"><h2>Installations</h2>
              <BarChart data={r.months} labelKey="month" fmtLabel={month} series={[{ key: "installations", label: "Installed", color: "var(--role)" }]} /></section>
            <section className="card"><h2>Requests</h2>
              <BarChart data={r.months} labelKey="month" fmtLabel={month} series={[
                { key: "requests_opened", label: "Raised", color: "var(--warn)" }, { key: "requests_resolved", label: "Solved", color: "var(--ok)" }]} /></section>
            <section className="card"><h2>Motor running hours</h2>
              <BarChart data={r.months} labelKey="month" fmtLabel={month} unit=" h" series={[{ key: "motor_hours", label: "Hours", color: "var(--water)" }]} /></section>
          </div>

          <section className="card table-scroll">
            <div className="card-head"><h2>Month by month</h2>
              <CsvButton name={`jalota-report-${months}-months.csv`} rows={r.months} columns={[["Month", (m) => m.month], ["Installations", (m) => m.installations],
                ["Requests raised", (m) => m.requests_opened], ["Requests solved", (m) => m.requests_resolved], ["Avg hours to solve", (m) => m.avg_resolve_hours ?? ""],
                ["Critical alerts", (m) => m.alerts_critical], ["Warnings", (m) => m.alerts_warning], ["Motor hours", (m) => m.motor_hours],
                ["Water pumped kL (est.)", (m) => m.water_kl], ["Electricity kWh (est.)", (m) => m.energy_kwh]]} />
            </div>
            <table className="admin-table num">
              <thead><tr><th>Month</th><th>Installed</th><th>Requests</th><th>Avg to solve</th><th>Alerts</th><th>Motor h</th><th>Water kL</th><th>kWh</th></tr></thead>
              <tbody>{[...r.months].reverse().map((m) => (
                <tr key={m.month}><td>{month(m.month)}</td><td>{m.installations}</td><td>{m.requests_resolved} / {m.requests_opened}</td>
                  <td>{hoursText(m.avg_resolve_hours)}</td><td>{m.alerts_critical} / {m.alerts_warning}</td><td>{m.motor_hours}</td><td>{n(m.water_kl)}</td><td>{n(m.energy_kwh)}</td></tr>
              ))}</tbody>
            </table>
            <p className="muted small">Requests: solved / raised. Alerts: critical / warnings.</p>
          </section>

          <section className="card table-scroll">
            <div className="card-head"><h2>Per technician</h2>
              <CsvButton name="jalota-technicians.csv" rows={r.per_technician} columns={[["Technician", (t) => t.technician], ["Owners", (t) => t.owners],
                ["Installations", (t) => t.installations], ["Open requests", (t) => t.open_requests], ["Escalated", (t) => t.escalated],
                ["Avg hours to solve", (t) => t.avg_resolve_hours ?? ""], ["Active", (t) => (t.active ? "yes" : "no")]]} />
            </div>
            {!r.per_technician.length ? <div className="muted">No technicians yet.</div> : (
              <Paged rows={r.per_technician} noun="technicians">{(rows) => (
<table className="admin-table num">
                <thead><tr><th>Technician</th><th>Owners</th><th>Installed</th><th>Open requests</th><th>Escalated</th><th>Avg to solve</th></tr></thead>
                <tbody>{rows.map((t) => (
                  <tr key={t.technician_id} className={t.active ? "" : "disabled"}>
                    <td><Link to={`/admin/users/${t.technician_id}`}>{t.technician}</Link></td><td>{t.owners}</td><td>{t.installations}</td>
                    <td>{t.open_requests}</td><td>{t.escalated}</td><td>{hoursText(t.avg_resolve_hours)}</td></tr>
                ))}</tbody>
              </table>
)}</Paged>
            )}
          </section>
        </>
      )}
    </div>
  );
}
