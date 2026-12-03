import { useState } from "react";
import {
  BarChart, LevelChart, PageHead, RangeTabs, Tiles, fmtTime, minutesText, useLoad,
} from "../../components/common.jsx";
import { DateFilter, Pager, usePaged } from "../../components/Pager.jsx";
import { UsageCard } from "./OwnerExtras.jsx";
import { PumpHealthCard, UsePatternCard, useSmart } from "../../components/SmartCards.jsx";
import { ControllerPicker, NoController, useController } from "./useController.jsx";

const RANGES = [["1", "24 h"], ["7", "7 days"], ["30", "30 days"]];

export default function OwnerAnalytics() {
  const ctl = useController();
  const [range, setRange] = useState("7");
  return (
    <div className="stack">
      <PageHead title="Analytics" sub="Water level, motor run time and schedule runs">
        <ControllerPicker {...ctl} />
        <RangeTabs value={range} onChange={setRange} options={RANGES} />
      </PageHead>
      <NoController devices={ctl.devices} />
      {ctl.dev && <Report key={`${ctl.dev.device_id}-${range}`} dev={ctl.dev} days={Number(range)} />}
    </div>
  );
}

function Report({ dev, days }) {
  const [readings] = useLoad(`/api/devices/${dev.device_id}/readings?hours=${days * 24}`, 60000);
  const [a] = useLoad(`/api/analytics?controller=${dev.device_id}&days=${days}`, 60000);
  const [usage] = useLoad(`/api/devices/${dev.device_id}/usage`, 60000);
  const smart = useSmart(dev.device_id);
  const [hist] = useLoad(`/api/analytics?controller=${dev.device_id}&days=30`, 120000);   // the lists below always look back 30 days
  const shortDate = (d) => new Date(d + "T00:00").toLocaleDateString([], { day: "numeric", month: "short" });
  return (
    <>
      <Tiles items={[
        { label: `Motor run, ${days === 1 ? "today" : `last ${days} days`}`, value: a ? minutesText(a.total_run_minutes) : "—" },
        { label: "Motor starts", value: a ? a.total_starts : "—" },
        { label: "Average run per day", value: a ? minutesText(a.total_run_minutes / days) : "—" },
      ]} />
      <UsageCard usage={usage} />
      <div className="sm-two">
        <PumpHealthCard smart={smart} />
        <UsePatternCard smart={smart} />
      </div>
      <section className="card">
        <h2>Water level history</h2>
        <h3>Overhead tank</h3>
        <LevelChart readings={readings} tank="O" long={days > 1} />
        <h3>Ground tank</h3>
        <LevelChart readings={readings} tank="G" long={days > 1} />
      </section>
      {days > 1 && (
        <section className="card">
          <h2>Motor run time per day</h2>
          <BarChart data={a?.run_per_day} labelKey="date" fmtLabel={shortDate} unit=" min"
            series={[{ key: "minutes", label: "Minutes", color: "var(--role)" }]} />
        </section>
      )}
      <div className="two-col">
        <section className="card">
          <h2>Motor ON / OFF history</h2>
          <EventTable rows={hist?.motor_history} empty="No motor changes in the last 30 days." />
        </section>
        <section className="card">
          <h2>Schedule run log</h2>
          <EventTable rows={hist?.schedule_log} empty="No schedule runs in the last 30 days." />
        </section>
      </div>
    </>
  );
}

// 10 rows at a time with page numbers, and a from / to date filter
function EventTable({ rows, empty }) {
  const p = usePaged(rows, (r) => r.ts);
  if (!rows) return <div className="muted">Loading…</div>;
  if (!rows.length) return <div className="muted small">{empty}</div>;
  return (
    <div className="hist">
      <DateFilter p={p} />
      {!p.shown.length ? <div className="muted small">Nothing on those dates.</div> : (
        <>
          <div className="table-scroll">
            <table>
              <thead><tr><th>When</th><th>Motor</th><th>Why</th></tr></thead>
              <tbody>
                {p.pageRows.map((r, i) => (
                  <tr key={`${r.ts}-${i}`}>
                    <td>{fmtTime(r.ts)}</td>
                    <td><span className={`pill ${r.on ? "pill-resolved" : ""}`}>{r.on ? "ON" : "OFF"}</span></td>
                    <td>{[r.mode, r.reason].filter(Boolean).join(" · ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager p={p} />
        </>
      )}
    </div>
  );
}
