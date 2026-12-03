// Admin → Enquiries: the questions sent from the footer of the home page. Reply by phone or email, then mark them answered.
import { useState } from "react";
import { api } from "../../api.js";
import { Msg, PageHead, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { CsvButton, Empty, Pager, ago, usePaged } from "./kit.jsx";

const TABS = [["new", "To answer"], ["done", "Answered"], ["", "All"]];
const TOPIC = { general: "General question", buy: "Wants to buy", install: "Installation or visit", support: "Help with a system", partner: "Partnership or dealer" };
const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
const digits = (s) => s.replace(/[^\d+]/g, "");

export default function AdminEnquiries() {
  const [status, setStatus] = useState("new");
  const [q, setQ] = useState("");
  const qs = new URLSearchParams({ ...(status && { status }), ...(q.trim() && { q: q.trim() }) }).toString();
  const list = usePaged(`/api/admin/enquiries${qs ? `?${qs}` : ""}`, 30, 30000);
  const [contact] = useLoad("/api/public/contact");
  const noContact = contact && !(contact.phone || contact.email || contact.address);
  return (
    <div className="stack admin-page">
      <PageHead title="Enquiries" sub="Questions sent from the form at the bottom of the home page. The longest waiting are on top of the dashboard's list.">
        <CsvButton name="jalota-enquiries.csv" rows={list.items} columns={[
          ["#", (r) => r.id], ["Name", (r) => r.name], ["Reach them on", (r) => r.contact], ["About", (r) => TOPIC[r.topic] || r.topic],
          ["Message", (r) => r.message], ["Received", (r) => r.created_at], ["Status", (r) => r.status], ["Note", (r) => r.note]]} />
      </PageHead>
      {noContact && (
        <div className="card admin-tip"><Icon name="info" size={18} /> The footer has no phone number or address yet. Add them in <a href="/admin/settings#contact">Settings → Contact details</a>.</div>
      )}
      <div className="filters">
        <div className="seg" role="tablist">
          {TABS.map(([v, l]) => <button key={v} role="tab" aria-selected={status === v} className={status === v ? "active" : ""} onClick={() => setStatus(v)}>{l}</button>)}
        </div>
        <label className="search-box"><Icon name="search" size={16} />
          <input type="search" placeholder="Search name, phone, email or message" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search enquiries" />
        </label>
      </div>
      {list.error && <div className="card warn-text">{list.error}</div>}
      {!list.items ? <div className="muted">Loading…</div> : !list.items.length ? <Empty>{status === "new" ? "Nothing waiting. Every enquiry has been answered." : "No enquiry matches."}</Empty> : (
        <div className="stack">
          {list.items.map((e) => <EnquiryCard key={e.id} e={e} onChanged={list.reload} />)}
        </div>
      )}
      <Pager {...list} />
    </div>
  );
}

function EnquiryCard({ e, onChanged }) {
  const [note, setNote] = useState(e.note || "");
  const [msg, setMsg] = useState(null);
  const done = e.status === "done";
  async function save(patch, text) {
    const r = await attempt(() => api(`/api/admin/enquiries/${e.id}`, { method: "PATCH", body: patch }), text, setMsg);
    if (r) onChanged();
  }
  return (
    <section className={`card enq ${done ? "enq-done" : ""}`} id={`enq-${e.id}`}>
      <div className="card-head">
        <h2>{e.name}</h2>
        <span className="muted small" title={fmtTime(e.created_at)}>{ago(e.created_at)} · {TOPIC[e.topic] || e.topic}</span>
      </div>
      <p className="enq-msg">{e.message}</p>
      <div className="row wrap">
        {isEmail(e.contact)
          ? <a className="btn ghost" href={`mailto:${e.contact}?subject=${encodeURIComponent("Your question to JALOTA")}`}><Icon name="mail" size={16} /> {e.contact}</a>
          : <>
              <a className="btn ghost" href={`tel:${digits(e.contact)}`}><Icon name="phone" size={16} /> {e.contact}</a>
              <a className="btn ghost" href={`https://wa.me/${digits(e.contact).replace(/^\+/, "")}`} target="_blank" rel="noreferrer"><Icon name="chat" size={16} /> WhatsApp</a>
            </>}
      </div>
      <div className="row wrap enq-actions">
        <input value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={300} placeholder="Note: what you told them" aria-label="Note" />
        <button type="button" className="ghost" onClick={() => save({ note }, "Note saved")} disabled={note.trim() === (e.note || "")}>Save note</button>
        {done
          ? <button type="button" className="ghost" onClick={() => save({ status: "new" }, "Opened again")}>Open again</button>
          : <button type="button" onClick={() => save({ status: "done", note }, "Marked as answered")}><Icon name="check" size={16} /> Mark answered</button>}
      </div>
      {done && e.handled_at && <div className="muted small">Answered {fmtTime(e.handled_at)}</div>}
      <Msg msg={msg} />
    </section>
  );
}
