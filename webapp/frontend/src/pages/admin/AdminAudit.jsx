// Admin → Audit log: who changed what, and when, for every login. Filter, search, export.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PageHead, fmtTime } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { CsvButton, Empty, Pager, RoleBadge, usePaged } from "./kit.jsx";

function Target({ e }) {
  if (!e.target_id) return <span className="muted">—</span>;
  if (e.target_type === "user") return <Link to={`/admin/users/${e.target_id}`}>User #{e.target_id}</Link>;
  if (e.target_type === "device") return <Link to={`/admin/devices?q=${e.target_id}`} className="mono">{e.target_id}</Link>;
  if (e.target_type === "request") return <Link to={`/admin/requests?open=${e.target_id}`}>Request #{e.target_id}</Link>;
  return <span>{e.target_type} {e.target_id}</span>;
}

export default function AdminAudit() {
  const [params] = useSearchParams();
  const actor = params.get("actor_id") || "";
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [result, setResult] = useState("");
  const [days, setDays] = useState(30);
  const qs = new URLSearchParams({ days: String(days), ...(actor && { actor_id: actor }), ...(q.trim() && { q: q.trim() }),
    ...(role && { role }), ...(result && { result }) }).toString();
  const list = usePaged(`/api/admin/audit?${qs}`, 100, 30000);

  return (
    <div className="stack admin-page">
      <PageHead title="Audit log" sub="Every change made through the app, by every login, and every login attempt. Passwords and keys are never recorded.">
        <CsvButton name="jalota-audit.csv" rows={list.items} columns={[["When", (e) => e.at], ["Who", (e) => e.actor_name], ["Role", (e) => e.actor_role],
          ["Viewed by admin", (e) => e.impersonator], ["Action", (e) => e.action], ["Target", (e) => `${e.target_type} ${e.target_id}`.trim()],
          ["Details", (e) => e.summary], ["Result", (e) => (e.ok ? "done" : `refused ${e.status}`)], ["IP", (e) => e.ip]]} />
      </PageHead>
      {actor && <div className="muted small">Showing what user #{actor} did. <Link to="/admin/audit">Show everyone</Link></div>}
      <div className="filters">
        <label className="search-box"><Icon name="search" size={16} />
          <input type="search" placeholder="Search action, person, details or ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the audit log" />
        </label>
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="">Every login</option>
          {["admin", "developer", "technician", "supporter", "owner"].map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
        </select>
        <select value={result} onChange={(e) => setResult(e.target.value)} aria-label="Result">
          <option value="">Done and refused</option><option value="ok">Done</option><option value="failed">Refused or failed</option>
        </select>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {[1, 7, 30, 90, 400].map((d) => <option key={d} value={d}>{d === 1 ? "Last 24 hours" : d === 400 ? "Everything kept" : `Last ${d} days`}</option>)}
        </select>
      </div>
      <section className="card table-scroll">
        {list.error && <div className="warn-text">{list.error}</div>}
        {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <Empty>Nothing recorded for these filters.</Empty> : (
          <table className="admin-table audit">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>On</th><th>Result</th></tr></thead>
            <tbody>{list.items.map((e) => (
              <tr key={e.id} className={e.ok ? "" : "row-bad"}>
                <td className="nowrap">{fmtTime(e.at)}</td>
                <td>
                  <div className="cell-main">{e.actor_id ? <Link to={`/admin/users/${e.actor_id}`}>{e.actor_name}</Link> : (e.actor_name || "—")}</div>
                  <div className="cell-sub">{e.actor_role && <RoleBadge role={e.actor_role} />}{e.impersonator && <> viewed by {e.impersonator}</>}{e.ip && <> · {e.ip}</>}</div>
                </td>
                <td><div className="cell-main">{e.action}</div>{e.summary && <div className="cell-sub">{e.summary}</div>}</td>
                <td><Target e={e} /></td>
                <td>{e.ok ? <span className="ok-text">Done</span> : <span className="warn-text">Refused ({e.status})</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <Pager {...list} />
      </section>
    </div>
  );
}
