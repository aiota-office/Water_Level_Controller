import { useEffect, useState } from "react";
import { BarChart, Donut, HBars, LiveBadge, PageHead, RangeTabs, Tiles, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { Paged } from "../../components/Pager.jsx";

const shortDate = (d) => new Date(d + "T00:00").toLocaleDateString([], { day: "numeric", month: "short" });

function ago(t) {
  const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const STATUS = {
  uploaded: { text: "Uploaded to PCB", tone: "ok", icon: "bolt" },
  compiled: { text: "Firmware built", tone: "info", icon: "chip" },
  generated: { text: "Code generated", tone: "muted", icon: "chip" },
  compile_failed: { text: "Build failed", tone: "bad", icon: "chip" },
  upload_failed: { text: "Upload failed", tone: "bad", icon: "usb" },
};

export default function DeveloperAnalytics() {
  const [days, setDays] = useState("14");
  const [a] = useLoad(`/api/analytics?days=${days}`, 15000);
  const [builds] = useLoad("/api/firmware/builds", 15000);
  const [devices] = useLoad("/api/firmware/devices", 15000);
  const [at, setAt] = useState(null);
  useEffect(() => { if (a) setAt(Date.now()); }, [a, builds]);

  if (!a) return <div className="muted">Loading…</div>;
  const b = a.builds;
  const total = a.programmed_per_day.reduce((x, d) => x + d.sensor + d.motor, 0);
  const assigned = devices ? devices.filter((d) => d.owner_id).length : 0;
  const waiting = devices ? devices.length - assigned : 0;
  const best = a.programmed_per_day.reduce((m, d) => Math.max(m, d.sensor + d.motor), 0);

  return (
    <div className="stack analytics-page">
      <PageHead title="Analytics" sub="Devices programmed, firmware in use, build and upload results">
        <LiveBadge at={at} />
        <RangeTabs value={days} onChange={setDays} options={[["7", "7 days"], ["14", "14 days"], ["30", "30 days"]]} />
      </PageHead>

      <Tiles items={[
        { label: `Programmed, last ${days} days`, value: total, icon: <Icon name="chip" size={18} />, accent: true, sub: best ? `Best day: ${best}` : "" },
        { label: "Sensor nodes this week", value: a.programmed_this_week.sensor, icon: <Icon name="chip" size={18} /> },
        { label: "Motor controllers this week", value: a.programmed_this_week.motor, icon: <Icon name="bolt" size={18} /> },
        { label: "Waiting for a technician", value: devices ? waiting : "—", icon: <Icon name="users" size={18} /> },
      ]} />

      <section className="card chart-card">
        <div className="card-head">
          <h2>Devices programmed per day</h2>
          <span className="muted small">Hover a bar for the numbers</span>
        </div>
        <BarChart key={days} data={a.programmed_per_day} labelKey="date" fmtLabel={shortDate} height={190}
          series={[{ key: "sensor", label: "Sensor nodes", color: "#22c58b" }, { key: "motor", label: "Motor controllers", color: "var(--role)" }]} />
      </section>

      <div className="three-col">
        <section className="card">
          <h2>Build success</h2>
          <Donut a={b.compiled} b={b.compile_failed} aLabel="Built OK" bLabel="Failed" aColor="#22c58b" bColor="var(--danger)" />
        </section>
        <section className="card">
          <h2>Upload success</h2>
          <Donut a={b.uploaded} b={b.upload_failed} aLabel="Uploaded" bLabel="Failed" aColor="var(--role)" bColor="var(--danger)" />
        </section>
        <section className="card">
          <h2>Fleet</h2>
          <Donut a={assigned} b={waiting} aLabel="With a user" bLabel="Waiting" aColor="#39a7e0" bColor="var(--warn)" />
        </section>
      </div>

      <div className="two-col">
        <section className="card">
          <h2>Firmware versions in use</h2>
          <Paged rows={a.firmware_versions} noun="versions">
            {(rows) => <HBars items={rows.map((x) => ({ label: x.version, value: x.count }))} />}
          </Paged>
        </section>
        <section className="card">
          <h2>Recent activity</h2>
          {!builds?.length ? <div className="muted small">Nothing yet. Program a board from New firmware.</div> : (
            <Paged rows={builds} noun="builds">
              {(rows) => (
                <ul className="timeline">
                  {rows.map((x, i) => {
                    const st = STATUS[x.status] || STATUS.generated;
                    return (
                      <li key={x.id} className={`tl-${st.tone}`} style={{ animationDelay: `${i * 60}ms` }}>
                        <span className="tl-dot"><Icon name={st.icon} size={14} /></span>
                        <span className="tl-body"><strong className="mono">{x.device_id}</strong> {st.text}{x.edited ? " · edited code" : ""}<small>v{x.fw_version} · {ago(x.updated_at)}</small></span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Paged>
          )}
        </section>
      </div>
    </div>
  );
}
