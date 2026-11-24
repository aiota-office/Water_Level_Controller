import { useState } from "react";
import { api } from "../../api.js";
import Avatar from "../../components/Avatar.jsx";
import { IssuesPanel, Msg, PageHead, attempt, useLoad } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { useController } from "./useController.jsx";

// The technician who installed the controller: whom to call for service
function ServiceCard() {
  const [techs] = useLoad("/api/my-technician");
  if (!techs?.length) return null;
  return (
    <section className="card service-contact">
      <h2><Icon name="wrench" size={18} /> Service and support</h2>
      <p className="muted small">Your installer looks after your system. Call or message them for a service visit.</p>
      {techs.map((t) => (
        <div className="tech-card" key={t.email}>
          <Avatar user={{ name: t.name, email: t.email, photo: t.photo }} size={52} />
          <div className="tech-info">
            <strong>{t.name}</strong>
            <span className="muted small">Installed by</span>
            <span className="tech-lines">
              {t.phone ? <a href={`tel:${t.phone}`}><Icon name="phone" size={15} /> {t.phone}</a> : <span className="muted small">No phone number added yet</span>}
              <a href={`mailto:${t.email}`}><Icon name="mail" size={15} /> {t.email}</a>
            </span>
          </div>
          <div className="tech-actions">
            {t.phone && <a className="btn" href={`tel:${t.phone}`}><Icon name="phone" size={16} /> Call</a>}
            {t.whatsapp && <a className="btn ghost" href={`https://wa.me/${t.whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a>}
          </div>
        </div>
      ))}
    </section>
  );
}

export default function OwnerRequests() {
  const { devices } = useController();
  const [issues, reload] = useLoad("/api/issues", 30000);
  return (
    <div className="stack">
      <PageHead title="Help requests" sub="Something not working? Your technician gets this straight away." />
      <ServiceCard />
      <section className="card">
        <h2>Raise an issue</h2>
        <RaiseIssue controllers={devices || []} onDone={reload} />
      </section>
      <section className="card">
        <h2>Your requests</h2>
        <IssuesPanel role="owner" issues={issues} reload={reload} />
      </section>
    </div>
  );
}

const QUICK = ["Motor not starting", "Motor not stopping", "Tank level not updating", "Wrong water level"];

function RaiseIssue({ controllers, onDone }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [ctrl, setCtrl] = useState("");
  const [msg, setMsg] = useState(null);
  async function submit(e) {
    e.preventDefault();
    const r = await attempt(() => api("/api/issues", {
      method: "POST",
      body: { title, description, controller_id: ctrl || controllers[0]?.device_id || null },
    }), "Sent to your technician", setMsg);
    if (r) { setTitle(""); setDescription(""); onDone(); }
  }
  return (
    <form className="stack-sm" onSubmit={submit}>
      <div className="row wrap">
        {QUICK.map((q) => <button type="button" key={q} className="chip" onClick={() => setTitle(q)}>{q}</button>)}
      </div>
      <input placeholder="What is the problem?" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} />
      <textarea placeholder="Details (optional)" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      {controllers.length > 1 && (
        <select value={ctrl} onChange={(e) => setCtrl(e.target.value)}>
          {controllers.map((c) => <option key={c.device_id} value={c.device_id}>{c.location || c.device_id}</option>)}
        </select>
      )}
      <div><button type="submit">Send to technician</button></div>
      <Msg msg={msg} />
    </form>
  );
}
