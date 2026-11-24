// Supporter dashboard: open request queue, and search any user or device ID.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { IssuesPanel, Online, PageHead, RangeTabs, Tiles, useLoad } from "../../components/common.jsx";

export default function SupporterQueue() {
  const [filter, setFilter] = useState("escalated");
  const [issues, reload] = useLoad(`/api/issues${filter ? `?status=${filter}` : ""}`, 20000);
  const [owners] = useLoad("/api/users?role=owner", 60000);
  const [devices] = useLoad("/api/devices", 30000);
  const [stats] = useLoad("/api/stats", 30000);
  const [q, setQ] = useState("");

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s || !owners || !devices) return null;
    const byOwner = owners.filter((o) => `${o.name} ${o.email} ${o.phone} ${o.address}`.toLowerCase().includes(s));
    const byDevice = devices.filter((d) => d.device_id.toLowerCase().includes(s));
    return { byOwner, byDevice };
  }, [q, owners, devices]);
  const ownerName = (id) => { const o = owners?.find((x) => x.id === id); return o ? (o.name || o.email) : "not assigned"; };

  return (
    <div className="stack">
      <PageHead title="Request queue" sub="Cases technicians could not solve. Open the user's setup, fix it, mark it resolved." />
      <Tiles items={[
        { label: "Waiting for you", value: stats ? stats.issues.escalated || 0 : "—" },
        { label: "In progress", value: stats ? stats.issues.in_progress || 0 : "—" },
        { label: "Users", value: owners ? owners.length : "—" },
        { label: "Devices online", value: stats ? `${stats.devices.online}/${stats.devices.total}` : "—" },
      ]} />
      <section className="card">
        <h2>Search any user or device ID</h2>
        <input type="search" placeholder="Name, email, phone, or a device ID like MC-E5965C" value={q} onChange={(e) => setQ(e.target.value)} />
        {results && (
          <div className="search-results">
            {!results.byOwner.length && !results.byDevice.length && <div className="muted small">Nothing found.</div>}
            {results.byOwner.map((o) => (
              <Link key={`o${o.id}`} to={`users/${o.id}`} className="result"><strong>{o.name || o.email}</strong><span className="muted small">{o.email}</span></Link>
            ))}
            {results.byDevice.map((d) => (
              <Link key={`d${d.id}`} to={d.owner_id ? `users/${d.owner_id}` : "users"} className="result">
                <strong className="mono">{d.device_id}</strong><span className="muted small">User: {ownerName(d.owner_id)}</span><Online on={d.online} />
              </Link>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <div className="card-head">
          <h2>Requests</h2>
          <RangeTabs value={filter} onChange={setFilter} options={[["escalated", "Waiting"], ["in_progress", "In progress"], ["resolved", "Resolved"], ["", "All"]]} />
        </div>
        <IssuesPanel role="supporter" issues={issues} reload={reload} users={owners || []} setupLink={(i) => `users/${i.owner_id}`} />
      </section>
    </div>
  );
}
