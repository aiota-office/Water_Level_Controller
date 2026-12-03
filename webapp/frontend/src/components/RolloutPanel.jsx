// Step-by-step firmware update over Wi-Fi: a small first group, a watch period, then everyone else. It stops by itself
// (and puts the first group back on the old version) if the first group has any problem. Developer and Admin pages.
import { useState } from "react";
import { api } from "../api.js";
import ConfirmButton from "./ConfirmButton.jsx";
import { Msg, attempt, fmtTime, useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";

const ACTIVE = ["first", "watching", "rest"];
const STATE = {
  waiting: "Waiting", sending: "Updating", ok: "Updated", failed: "Problem", skipped: "Skipped", put_back: "Old version back",
};
const PHASE = { first: "First group", watching: "Watching", rest: "Everyone else", done: "Finished", stopped: "Stopped" };

export default function RolloutPanel() {
  const [list, reload] = useLoad("/api/firmware/rollouts", 5000);
  const [templates] = useLoad("/api/firmware/templates?kind=motor");
  const active = list?.find((r) => ACTIVE.includes(r.state));
  const past = (list || []).filter((r) => !ACTIVE.includes(r.state)).slice(0, 4);
  return (
    <section className="card ro-card">
      <div className="card-head">
        <h2><Icon name="layers" size={18} /> Step-by-step update</h2>
        <span className="muted small">Safer than updating every controller at once</span>
      </div>
      {active ? <Running r={active} reload={reload} /> : <StartForm templates={templates} reload={reload} />}
      {past.length > 0 && (
        <details className="ro-past">
          <summary className="small">Earlier step-by-step updates ({past.length})</summary>
          <ul>
            {past.map((r) => (
              <li key={r.id}><span className={`ro-tag ro-${r.state}`}>{PHASE[r.state]}</span> <strong>{r.version}</strong>
                <span className="muted small"> · {fmtTime(r.created_at)} · {r.reason}</span></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function StartForm({ templates, reload }) {
  const motor = (templates || []).filter((t) => t.kind === "motor");
  const current = motor.find((t) => t.is_active);
  const [f, setF] = useState({ template_id: "", first_pct: 10, soak_min: 30 });
  const [plan, setPlan] = useState(null);
  const [msg, setMsg] = useState(null);
  const body = () => ({ template_id: f.template_id ? Number(f.template_id) : null, first_pct: Number(f.first_pct), soak_min: Number(f.soak_min) });
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPlan(null); };
  async function check() {
    const r = await attempt(() => api("/api/firmware/rollouts", { method: "POST", body: { ...body(), dry_run: true } }), "", setMsg);
    if (r) { setPlan(r); setMsg(null); }
  }
  async function start() {
    const r = await attempt(() => api("/api/firmware/rollouts", { method: "POST", body: body() }), "Started. The first group is being updated now.", setMsg);
    if (r) { setPlan(null); reload(); }
  }
  return (
    <div className="ro-form">
      <p className="muted small">1. A small first group gets the new version. 2. It runs for a while; if any of them fails, goes back by itself, goes offline or has a motor fault, the update stops and they get their old version back. 3. Then everyone else is updated.</p>
      <div className="grid-form">
        <label>Version
          <select value={f.template_id} onChange={set("template_id")}>
            <option value="">{current ? `${current.version} (current)` : "The current version"}</option>
            {motor.filter((t) => !t.is_active).map((t) => <option key={t.id} value={t.id}>{t.version}</option>)}
          </select>
        </label>
        <label>First group
          <select value={f.first_pct} onChange={set("first_pct")}>{[5, 10, 25, 50].map((n) => <option key={n} value={n}>{n}% of the controllers</option>)}</select>
        </label>
        <label>Watch the first group for
          <select value={f.soak_min} onChange={set("soak_min")}>{[[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [180, "3 hours"], [720, "12 hours"], [1440, "1 day"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <div className="ro-form-btns"><button type="button" className="ghost" onClick={check}><Icon name="search" size={16} /> Check who gets it</button></div>
      </div>
      {plan && (
        <div className="ro-plan">
          {plan.targets.length ? (
            <>
              <p><strong>{plan.targets.length}</strong> controller{plan.targets.length === 1 ? "" : "s"} will get <strong>{plan.version}</strong>: the first <strong>{plan.first_group}</strong> now, the rest after {f.soak_min >= 60 ? `${f.soak_min / 60} h` : `${f.soak_min} min`} if all is well.</p>
              <ConfirmButton question={`Start updating ${plan.targets.length} controller${plan.targets.length === 1 ? "" : "s"} to ${plan.version}?`}
                detail="Motors that are running are updated once they stop. Every controller goes back to its old version by itself if the new one can't reach the app."
                onConfirm={start} yes="Yes, start" className="">Start the update</ConfirmButton>
            </>
          ) : <p>No controller needs {plan.version}.</p>}
          {plan.left_out.length > 0 && (
            <details><summary className="small">Left out ({plan.left_out.length})</summary>
              <ul className="small">{plan.left_out.map((x) => <li key={x.device_id}><code>{x.device_id}</code> {x.why}</li>)}</ul></details>
          )}
        </div>
      )}
      <Msg msg={msg} />
    </div>
  );
}

function Running({ r, reload }) {
  const [msg, setMsg] = useState(null);
  const steps = ["first", "watching", "rest"];
  const at = steps.indexOf(r.state);
  const first = r.devices.filter((d) => d.wave === 1);
  const rest = r.devices.filter((d) => d.wave === 2);
  const act = (path, text) => attempt(() => api(`/api/firmware/rollouts/${r.id}/${path}`, { method: "POST" }), text, setMsg).then(reload);
  return (
    <div className="ro-run">
      <div className="ro-title"><strong>Updating to {r.version}</strong><span className="muted small">started {fmtTime(r.created_at)}</span></div>
      <ol className="ro-steps">
        {steps.map((s, i) => (
          <li key={s} className={i < at ? "done" : i === at ? "now" : ""}>
            <span className="ro-dot">{i < at ? <Icon name="check" size={14} /> : i + 1}</span>
            <span>{s === "first" ? `First group (${first.length})` : s === "watching" ? (r.state === "watching" && r.watch_until ? `Watching until ${new Date(r.watch_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : `Watch ${r.soak_min} min`) : `Everyone else (${rest.length})`}</span>
          </li>
        ))}
      </ol>
      <div className="ro-chips">
        {r.devices.map((d) => (
          <span key={d.device_id} className={`ro-chip ro-${d.state} ${d.wave === 1 ? "first" : ""}`} title={d.msg || STATE[d.state]}>
            <code>{d.device_id}</code> {STATE[d.state]}
          </span>
        ))}
      </div>
      <div className="row wrap">
        {r.state === "watching" && <button type="button" onClick={() => act("continue", "Sending it to everyone now")}><Icon name="next" size={16} /> Update everyone now</button>}
        <ConfirmButton question="Stop this update?" detail="Controllers still waiting will not be updated. The ones already updated keep the new version."
          onConfirm={() => act("stop", "Stopped")} yes="Yes, stop" className="ghost">Stop</ConfirmButton>
        {r.state !== "rest" && (
          <ConfirmButton question="Stop and put the old version back?" detail="The first group gets the version it ran before (when that version is in the firmware library)."
            onConfirm={() => attempt(() => api(`/api/firmware/rollouts/${r.id}/stop?put_back=true`, { method: "POST" }), "Stopped; the old version is going back", setMsg).then(reload)} yes="Yes, stop and undo">Stop and undo</ConfirmButton>
        )}
      </div>
      <Msg msg={msg} />
    </div>
  );
}
