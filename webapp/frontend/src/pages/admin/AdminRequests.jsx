// Admin → Requests: every help request, how long it has waited, who has it. Hand it over, reply, close.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { CsvButton, Empty, Pager, hoursText, usePaged } from "./kit.jsx";

const TABS = [["active", "Not solved"], ["escalated", "Escalated"], ["open", "Open"], ["in_progress", "In progress"], ["resolved", "Solved"], ["", "All"]];
const STATUS = { open: "Open", in_progress: "In progress", escalated: "Escalated", resolved: "Solved" };

export default function AdminRequests() {
  const [params] = useSearchParams();
  const focus = Number(params.get("open")) || null;
  const [status, setStatus] = useState(focus ? "" : "active");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(focus);
  const qs = new URLSearchParams({ ...(status && { status }), ...(q.trim() && { q: q.trim() }) }).toString();
  const list = usePaged(`/api/admin/requests${qs ? `?${qs}` : ""}`, 30, 30000);
  const [techs] = useLoad("/api/admin/users?role=technician&state=active&limit=500");
  const [sups] = useLoad("/api/admin/users?role=supporter&state=active&limit=500");
  useEffect(() => { if (focus) document.getElementById(`req-${focus}`)?.scrollIntoView({ block: "center" }); }, [focus, list.items]);

  return (
    <div className="stack admin-page">
      <PageHead title="Requests" sub="Every help request from owners and technicians. The longest waiting are the ones to chase.">
        <CsvButton name="jalota-requests.csv" rows={list.items} columns={[
          ["#", (r) => r.id], ["Title", (r) => r.title], ["Status", (r) => r.status], ["Owner", (r) => r.owner], ["Device", (r) => r.controller_id || ""],
          ["Technician", (r) => r.technician], ["Supporter", (r) => r.supporter], ["Raised", (r) => r.created_at], ["Solved", (r) => r.resolved_at || ""],
          ["Waiting hours", (r) => r.waiting_hours ?? ""], ["Took hours", (r) => r.took_hours ?? ""]]} />
      </PageHead>
      <div className="filters">
        <div className="seg" role="tablist">
          {TABS.map(([v, l]) => <button key={v} role="tab" aria-selected={status === v} className={status === v ? "active" : ""} onClick={() => setStatus(v)}>{l}</button>)}
        </div>
        <label className="search-box"><Icon name="search" size={16} />
          <input type="search" placeholder="Search title, text or device" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search requests" />
        </label>
      </div>
      {list.error && <div className="card warn-text">{list.error}</div>}
      {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <section className="card"><Empty>No request here.</Empty></section> : (
        <div className="req-list">
          {list.items.map((r) => (
            <Request key={r.id} r={r} open={openId === r.id} toggle={() => setOpenId(openId === r.id ? null : r.id)}
              techs={techs} sups={sups} reload={list.reload} />
          ))}
        </div>
      )}
      <Pager {...list} />
    </div>
  );
}

function Request({ r, open, toggle, techs, sups, reload }) {
  const [msg, setMsg] = useState(null);
  const [reply, setReply] = useState("");
  const late = r.waiting_hours != null && (r.status === "escalated" ? r.waiting_hours >= 48 : r.waiting_hours >= 72);
  const change = (body, ok) => attempt(() => api(`/api/admin/requests/${r.id}`, { method: "PATCH", body }), ok, setMsg).then(reload);
  async function send(e) {
    e.preventDefault();
    if (!reply.trim()) return;
    const ok = await attempt(() => api(`/api/issues/${r.id}/notes`, { method: "POST", body: { text: reply.trim() } }), "Reply added", setMsg);
    if (ok) { setReply(""); reload(); }
  }
  return (
    <section id={`req-${r.id}`} className={`card req status-${r.status}${late ? " late" : ""}`}>
      <button type="button" className="req-head" onClick={toggle} aria-expanded={open}>
        <span className="req-title"><strong>#{r.id} {r.title}</strong>
          <small className="muted">{r.raised_by_role === "technician" ? "From a technician" : "From the owner"} · {r.owner || "—"}{r.controller_id && ` · ${r.controller_id}`}</small></span>
        <span className={`pill pill-${r.status}`}>{STATUS[r.status]}</span>
        <span className={`req-wait${late ? " bad" : ""}`}>{r.status === "resolved" ? `took ${hoursText(r.took_hours)}` : `waiting ${hoursText(r.waiting_hours)}`}</span>
      </button>
      {open && (
        <div className="req-body">
          {r.description && <p>{r.description}</p>}
          <div className="req-assign">
            <label>Technician
              <select value={r.technician_id || ""} onChange={(e) => e.target.value && change({ technician_id: Number(e.target.value) }, "Technician changed")}>
                <option value="">{r.technician_id ? "" : "None"}</option>
                {(techs || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
              </select>
            </label>
            <label>Supporter
              <select value={r.supporter_id || ""} onChange={(e) => e.target.value && change({ supporter_id: Number(e.target.value) }, "Supporter changed")}>
                <option value="">{r.supporter_id ? "" : "None"}</option>
                {(sups || []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
              </select>
            </label>
            <label>Status
              <select value={r.status} onChange={(e) => change({ status: e.target.value }, "Status changed")}>
                {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </div>
          <div className="muted small">Raised {fmtTime(r.created_at)}{r.escalated_at && ` · escalated ${fmtTime(r.escalated_at)}`}{r.resolved_at && ` · solved ${fmtTime(r.resolved_at)}`}
            {r.owner_id && <> · <Link to={`/admin/users/${r.owner_id}`}>Open owner</Link></>}</div>
          {r.notes.map((n) => <div className="note" key={n.id}><span className="muted small">{n.author || n.author_role} ({n.author_role}) · {fmtTime(n.created_at)}</span><div>{n.text}</div></div>)}
          {r.status !== "resolved" && (
            <form className="row" onSubmit={send}>
              <input placeholder="Write a reply…" value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Reply" />
              <button type="submit" className="ghost">Reply</button>
            </form>
          )}
          <div className="row wrap">
            <ConfirmButton question={`Delete request #${r.id}?`} detail="Its replies are deleted too. This can't be undone."
              onConfirm={async () => { await api(`/api/issues/${r.id}`, { method: "DELETE" }); reload(); }}>Delete</ConfirmButton>
          </div>
          <Msg msg={msg} />
        </div>
      )}
    </section>
  );
}
