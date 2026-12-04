// Admin → Alerts: every alert of every site, and whether the email / SMS reached the owner. Test the channels.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { HBars, Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { CsvButton, Empty, Kpi, Pager, usePaged } from "./kit.jsx";

const CHANNEL = { email: "Email", sms: "SMS", whatsapp: "WhatsApp" };

function Delivery({ sent }) {
  const entries = Object.entries(sent || {});
  if (!entries.length) return <span className="muted small">—</span>;
  return (
    <span className="chips">
      {entries.map(([ch, res]) => {
        const s = String(res);
        const cls = s === "sent" ? "ok" : s.startsWith("failed") ? "bad" : "off";
        return <span key={ch} className={`dchip dchip-${cls}`} title={s}>{CHANNEL[ch] || ch}: {s === "sent" ? "sent" : s.startsWith("failed") ? "failed" : s}</span>;
      })}
    </span>
  );
}

export default function AdminAlerts() {
  const [params] = useSearchParams();
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(params.get("failed") === "1");
  const [level, setLevel] = useState("");
  const [days, setDays] = useState(30);
  const qs = new URLSearchParams({ days: String(days), ...(active && { active: "true" }), ...(failed && { failed: "true" }), ...(level && { level }) }).toString();
  const list = usePaged(`/api/admin/alerts?${qs}`, 10, 60000);
  const [sum] = useLoad(`/api/admin/alerts/summary?days=${days}`, 60000);

  return (
    <div className="stack admin-page">
      <PageHead title="Alerts" sub="Every alert from every site, and whether the message reached the owner.">
        <CsvButton name="jalota-alerts.csv" rows={list.items} columns={[["Started", (a) => a.started_at], ["Cleared", (a) => a.cleared_at || ""],
          ["Controller", (a) => a.controller_id], ["Owner", (a) => a.owner], ["Alert", (a) => a.title], ["Level", (a) => a.level],
          ["Text", (a) => a.text], ["Delivery", (a) => Object.entries(a.sent || {}).map(([k, v]) => `${k}: ${v}`).join("; ")]]} />
      </PageHead>

      {sum && (
        <div className="admin-grid">
          <section className="card">
            <h2>Last {days} days</h2>
            <div className="kpis compact">
              <Kpi label="Active now" value={sum.active} tone={sum.active ? "var(--warn)" : undefined} />
              <Kpi label="Alerts" value={sum.total} />
              <Kpi label="Messages that failed" value={sum.failed_messages} tone={sum.failed_messages ? "var(--danger)" : undefined} />
            </div>
            <HBars items={sum.by_kind.slice(0, 8).map((k) => ({ label: k.title || k.kind, value: k.count }))} />
          </section>
          <section className="card">
            <h2>Message channels</h2>
            <ul className="plain-list">
              {Object.entries(sum.channels).map(([ch, ok]) => (
                <li key={ch}><span className={`dot ${ok ? "on" : "off"}`}>{CHANNEL[ch] || ch}</span><span className="muted small">{ok ? "set up" : "not set up"}</span></li>
              ))}
              {!Object.keys(sum.channels).length && <li className="muted small">No channel is switched on (ALERT_CHANNELS in the server's .env).</li>}
            </ul>
            {sum.sms_provider && <p className="muted small">SMS goes through {sum.sms_provider}.</p>}
            <TestAlert />
          </section>
        </div>
      )}

      <div className="filters">
        <label className="admin-check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active only</label>
        <label className="admin-check"><input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Message failed</label>
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level">
          <option value="">Critical and warning</option><option value="critical">Critical</option><option value="warning">Warning</option>
        </select>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
      </div>

      <section className="card table-scroll">
        {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <Empty>No alert matches.</Empty> : (
          <table className="admin-table">
            <thead><tr><th>Started</th><th>Alert</th><th>Site</th><th>Message</th><th>State</th></tr></thead>
            <tbody>{list.items.map((a) => (
              <tr key={a.id} className={a.delivery_failed ? "row-bad" : ""}>
                <td>{fmtTime(a.started_at)}</td>
                <td><div className="cell-main"><span className={`lvl lvl-${a.level}`} />{a.title || a.kind}</div><div className="cell-sub">{a.text}</div></td>
                <td><Link to={`/admin/devices?q=${a.controller_id}`} className="mono">{a.controller_id}</Link>
                  {a.owner_id && <div className="cell-sub"><Link to={`/admin/users/${a.owner_id}`}>{a.owner}</Link></div>}</td>
                <td><Delivery sent={a.sent} /></td>
                <td>{a.active ? <span className="pill pill-warn">Active</span> : <span className="muted small">Cleared {fmtTime(a.cleared_at)}</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <Pager {...list} />
      </section>
    </div>
  );
}

function TestAlert() {
  const [f, setF] = useState({ email: "", phone: "" });
  const [msg, setMsg] = useState(null);
  async function send(e) {
    e.preventDefault();
    if (!f.email.trim() && !f.phone.trim()) return setMsg({ ok: false, text: "Enter an email or a phone number." });
    const r = await attempt(() => api("/api/alerts/test", { method: "POST", body: f }), "Test sent", setMsg);
    if (r) setMsg({ ok: true, text: Object.entries(r.results || {}).map(([k, v]) => `${CHANNEL[k] || k}: ${v}`).join(" · ") || "Nothing to send: no channel is set up." });
  }
  return (
    <form className="test-alert" onSubmit={send}>
      <h3>Send a test message</h3>
      <div className="row wrap">
        <input type="email" placeholder="email@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-label="Test email" />
        <input type="tel" placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Test phone" />
        <button type="submit" className="ghost"><Icon name="mail" size={16} /> Send test</button>
      </div>
      <Msg msg={msg} />
    </form>
  );
}
