// Owner schedules: a 24-hour timeline, the next run, add / change / delete (max 4, same as the firmware),
// and whether the controller has the latest list yet.
import { useState } from "react";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { Msg, PageHead, useLoad } from "../../components/common.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import Icon from "../../components/Icon.jsx";
import { AwayCard } from "./OwnerExtras.jsx";
import { ControllerPicker, NoController, useController } from "./useController.jsx";
import { durationMin, durationText, fromMin, inWindow, nextSchedule, overlaps, toMin, useLive, useNow } from "./live.js";

const PRESETS = [
  ["Early morning", "05:30", "06:00"], ["Morning", "07:00", "07:30"],
  ["Afternoon", "14:00", "14:30"], ["Evening", "18:00", "18:30"],
];

export default function OwnerSchedules() {
  const ctl = useController();
  return (
    <div className="stack">
      <PageHead title="Schedules" sub="Run the motor at set times every day. Up to 4 schedules.">
        <ControllerPicker {...ctl} />
      </PageHead>
      <NoController devices={ctl.devices} />
      {ctl.dev && <ScheduleEditor key={ctl.dev.device_id} dev={ctl.dev} />}
    </div>
  );
}

// 24-hour bar with each schedule's window and a "now" marker
function DayTimeline({ schedules, editing, draft }) {
  const now = useNow(30000);
  const d = new Date(now);
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const pct = (m) => `${(m / 1440) * 100}%`;
  const segs = (s) => {
    const on = toMin(s.on_time), off = toMin(s.off_time);
    return on < off ? [[on, off]] : [[on, 1440], [0, off]];
  };
  const list = [...(schedules || []).filter((s) => s.id !== editing), ...(draft ? [{ ...draft, id: "draft" }] : [])];
  return (
    <div className="timeline-day">
      <div className="tl-track">
        {[0, 6, 12, 18].map((h) => <span key={h} className="tl-hour" style={{ left: pct(h * 60) }} />)}
        {list.map((s) => segs(s).map(([a, b], i) => (
          <span key={`${s.id}-${i}`} className={`tl-bar ${s.id === "draft" ? "draft" : ""} ${inWindow(s, nowMin) && s.id !== "draft" ? "live" : ""}`}
            style={{ left: pct(a), width: pct(b - a) }} title={`${s.on_time} → ${s.off_time}`} />
        )))}
        <span className="tl-now" style={{ left: pct(nowMin) }} title={`Now ${fromMin(nowMin)}`}><i /></span>
      </div>
      <div className="tl-labels"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
    </div>
  );
}

function SyncBadge({ sync }) {
  if (!sync || sync.state === "none") return null;
  if (sync.state === "synced") return <span className="sync ok">✓ On the controller</span>;
  if (sync.state === "waiting") return <span className="sync waiting">⏳ Waiting for the controller to pick it up</span>;
  return <span className="sync bad">✗ Controller refused: {sync.text}</span>;
}

function ScheduleEditor({ dev }) {
  const { user } = useAuth();
  const [schedules, reload] = useLoad(`/api/devices/${dev.device_id}/schedules`);
  const [usage, reloadUsage] = useLoad(`/api/devices/${dev.device_id}/usage`, 60000);
  const { data: live, reload: reloadLive } = useLive(dev.device_id, 5000);
  const [msg, setMsg] = useState(null);
  const [on, setOn] = useState("06:00");
  const [off, setOff] = useState("06:30");
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  useNow(30000);

  const others = (schedules || []).filter((s) => s.id !== editing);
  const draft = { on_time: on, off_time: off };
  const clash = on !== off ? others.find((s) => overlaps(s, draft)) : null;
  const full = schedules && schedules.length >= 4 && !editing;
  const mins = durationMin(on, off);
  const next = nextSchedule(schedules);
  const online = live?.device?.online;

  async function save(e) {
    e.preventDefault();
    if (on === off) return setMsg({ ok: false, text: "ON and OFF time must be different." });
    setBusy(true);
    setMsg(null);
    try {
      // Change = remove the old one, then add the new times
      if (editing) await api(`/api/devices/${dev.device_id}/schedules/${editing}`, { method: "DELETE" });
      await api(`/api/devices/${dev.device_id}/schedules`, { method: "POST", body: { on_time: on, off_time: off } });
      setMsg({ ok: true, text: `${editing ? "Schedule changed" : "Schedule added"}. ${online ? "The controller gets it within seconds." : "The controller is offline: it gets it when it's back on Wi-Fi."}` });
      setEditing(null);
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
    reload(); reloadLive();
  }
  async function remove(id) {
    await api(`/api/devices/${dev.device_id}/schedules/${id}`, { method: "DELETE" });
    if (editing === id) setEditing(null);
    setMsg({ ok: true, text: "Schedule deleted." });
    reload(); reloadLive();
  }
  function edit(s) {
    setEditing(s.id);
    setOn(s.on_time);
    setOff(s.off_time);
    setMsg(null);
  }

  return (
    <>
      <section className="card sched-hero">
        <div className="sched-hero-top">
          <div className="next-run">
            <Icon name="clock" size={30} />
            <div>
              <div className="next-big">{!next ? "No schedules yet" : next.running ? `Running now, until ${next.s.off_time}` : `Next ON at ${next.s.on_time}`}</div>
              <div className="muted small">{!next ? "Add one below." : next.running ? `${durationText(next.inMin)} left` : `in ${durationText(next.inMin)}, for ${durationText(durationMin(next.s.on_time, next.s.off_time))}`}</div>
            </div>
          </div>
          <SyncBadge sync={live?.schedule_sync} />
        </div>
        <DayTimeline schedules={schedules} editing={editing} draft={!full && on !== off ? draft : null} />
        {!online && live && <p className="warn small">The controller is offline. Changes are kept here and sent as soon as it's back on Wi-Fi. Schedules also need the time, which it gets from Wi-Fi.</p>}
      </section>

      <div className="two-col">
        <section className="card">
          <h2>{editing ? "Change schedule" : "Add a schedule"}</h2>
          <form className="stack-sm" onSubmit={save}>
            <div className="time-pick">
              <label>Motor ON at<input type="time" value={on} onChange={(e) => setOn(e.target.value)} required /></label>
              <span className="time-arrow">→</span>
              <label>Motor OFF at<input type="time" value={off} onChange={(e) => setOff(e.target.value)} required /></label>
            </div>
            <div className="muted small">{on === off ? "Pick two different times." : `Runs ${durationText(mins)} every day${toMin(off) < toMin(on) ? " (through midnight)" : ""}.`}</div>
            {mins > 120 && <div className="warn">That's a long run. The controller stops anyway when the tank is full, and after its maximum run time.</div>}
            {clash && <div className="warn">Overlaps {clash.on_time}–{clash.off_time}. It still works, but one run is enough.</div>}
            <div className="chips">
              {PRESETS.map(([label, a, b]) => (
                <button type="button" key={label} className="chip" onClick={() => { setOn(a); setOff(b); }}>{label} {a}–{b}</button>
              ))}
            </div>
            <div className="row wrap">
              <button type="submit" disabled={full || busy || on === off}>{busy ? "Saving…" : editing ? "Save change" : "Add schedule"}</button>
              {editing && <button type="button" className="ghost" onClick={() => setEditing(null)}>Cancel</button>}
            </div>
            {full && <p className="muted small">4 schedules is the maximum. Delete one to add another.</p>}
            <Msg msg={msg} />
          </form>
        </section>

        <section className="card">
          <h2>Your schedules</h2>
          {!schedules ? <div className="muted">Loading…</div> : !schedules.length ? <div className="muted">No schedules yet.</div> : (
            <div className="sched-list">
              {[...schedules].sort((a, b) => toMin(a.on_time) - toMin(b.on_time)).map((s) => {
                const isNext = next?.s.id === s.id;
                return (
                  <div className={`sched ${editing === s.id ? "editing" : ""} ${isNext ? "next" : ""}`} key={s.id}>
                    <div className="sched-times">
                      <span><small>ON</small>{s.on_time}</span>
                      <span className="arrow">→</span>
                      <span><small>OFF</small>{s.off_time}</span>
                    </div>
                    <div className="muted small">{durationText(durationMin(s.on_time, s.off_time))} every day{isNext ? (next.running ? " · running now" : " · next") : ""}</div>
                    <div className="row">
                      <button className="small-btn" onClick={() => edit(s)}>Change</button>
                      <ConfirmButton question={`Delete ${s.on_time}–${s.off_time}?`} onConfirm={() => remove(s.id)}>Delete</ConfirmButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <p className="muted small">Safety rules still apply: the motor stops when the overhead tank is full and won't run when the ground tank is low, whatever the schedule says.</p>
        </section>
      </div>

      <AwayCard deviceId={dev.device_id} usage={usage} canControl={!(user.parent_id && user.can_control === false)} reload={async () => { await reloadUsage(); await reload(); await reloadLive(); }} />
    </>
  );
}
