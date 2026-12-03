// One user's setup: account, devices (3D + configuration), sensors, requests.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAuth } from "../../auth.jsx";
import { IssuesPanel, Msg, Online, attempt, fmtTime, useLoad } from "../../components/common.jsx";
import Avatar from "../../components/Avatar.jsx";
import Icon from "../../components/Icon.jsx";
import ConfigPanel from "../../components/staff/ConfigPanel.jsx";
import SensorSettings from "../../components/staff/SensorSettings.jsx";
import SiteScene, { Safe3D } from "../../components/three/SiteScene.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import MotorQuick from "../../components/staff/MotorQuick.jsx";
import SiteSettings from "../../components/staff/SiteSettings.jsx";
import { ForecastCard, PumpHealthCard, useSmart } from "../../components/SmartCards.jsx";
import { MeterLive, MeterSettings } from "../../components/MeterBits.jsx";
import TankPicker from "../../components/staff/TankPicker.jsx";
import UsbBar from "../../components/staff/UsbBar.jsx";
import { usbLink, useUsbLink } from "../../lib/usbLink.js";
import { tankName } from "../../lib/tanks.js";

export default function UserDetail() {
  const { ownerId } = useParams();
  const { user } = useAuth();
  const id = Number(ownerId);
  const [owners, reloadOwners] = useLoad("/api/users?role=owner");
  const [devices, reloadDevices] = useLoad(`/api/devices?owner_id=${id}&watch=1`, 1500);   // live levels: every 1.5 s
  const [issues, reloadIssues] = useLoad("/api/issues", 30000);
  const owner = owners?.find((o) => o.id === id);
  const mine = (devices || []).filter((d) => d.owner_id === id);
  const ctrls = mine.filter((d) => d.kind === "motor");
  const sensors = mine.filter((d) => d.kind === "sensor");
  const [open, setOpen] = useState(null);
  const ctrlOpen = ctrls.find((c) => c.device_id === (open || ctrls[0]?.device_id));

  if (!owners) return <div className="muted">Loading…</div>;
  if (!owner) return <div className="card">User not found. <Link to={`/${user.role}/users`}>Back to users</Link></div>;

  return (
    <div className="stack">
      <Link to={`/${user.role}/users`} className="back-link"><Icon name="back" size={16} /> Users</Link>
      <div className="user-hero">
        <Avatar user={owner} size={60} ring />
        <div className="grow">
          <h1>{owner.name || owner.email}</h1>
          <div className="profile-contact">
            <span><Icon name="mail" size={15} /> {owner.email}</span>
            {owner.phone && <span><Icon name="phone" size={15} /> {owner.phone}</span>}
            {owner.address && <span><Icon name="home" size={15} /> {owner.address}</span>}
          </div>
        </div>
        <div className="user-hero-stats">
          <div><strong>{mine.filter((d) => d.online).length}/{mine.length}</strong><small>online</small></div>
          <div><strong>{sensors.length}</strong><small>sensors</small></div>
        </div>
        {!owner.is_active && <span className="pill">Disabled</span>}
      </div>

      {ctrls.length > 1 && (
        <div className="seg">
          {ctrls.map((c) => <button key={c.device_id} className={ctrlOpen?.device_id === c.device_id ? "active" : ""} onClick={() => setOpen(c.device_id)}>{c.device_id}</button>)}
        </div>
      )}
      {!devices && <div className="card muted">Loading the devices…</div>}
      {devices && !ctrls.length && <div className="card muted">No motor controller yet. Add one below or run a new installation.</div>}
      {ctrlOpen && <ControllerView key={ctrlOpen.device_id} dev={ctrlOpen} sensors={sensors.filter((x) => x.motor_ctrl_id === ctrlOpen.device_id)} reload={reloadDevices} />}

      {sensors.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Sensor nodes</h2><span className="muted small">Sensors have no Wi-Fi: tank details go to them over USB</span></div>
          <div className="sensor-grid">
            {sensors.map((s) => <SensorSettings key={s.device_id} dev={s} onSaved={reloadDevices} />)}
          </div>
        </section>
      )}

      <DeviceList devices={mine} reload={reloadDevices} />

      <AddDevice ownerId={id} controllers={ctrls} onDone={reloadDevices} />

      <div className="two-col">
        <ManageAccount owner={owner} reload={reloadOwners} />
        <section className="card">
          <h2>Requests</h2>
          {user.role === "technician" && <RaiseToSupporter ownerId={id} controllers={ctrls} onDone={reloadIssues} />}
          <IssuesPanel role={user.role} issues={issues?.filter((i) => i.owner_id === id)} reload={reloadIssues} users={owners} />
        </section>
      </div>
    </div>
  );
}

function ControllerView({ dev, sensors, reload }) {
  const st = dev.status || {};
  const smart = useSmart(dev.device_id, !!st.motor?.on);
  const th = st.thresholds || {};
  const s = st.sensors || [];
  return (
    <>
      <section className="card scene-card">
        <div className="card-head">
          <h2>{dev.location || dev.device_id}</h2>
          <div className="row"><Online on={dev.online} usbAt={st.usb_at} rejected={dev.key_rejected} /><span className="muted small">fw {dev.fw_version || "—"} · last Wi-Fi report {dev.last_seen ? fmtTime(dev.last_seen) : "never"}{st.usb_at ? ` · read over USB ${fmtTime(st.usb_at)}` : ""}</span></div>
        </div>
        <Safe3D fallback={<div className="muted small">3D not available in this browser.</div>}>
          <SiteScene height={300} overhead={s.find((x) => x.type === "O")?.level} ground={s.find((x) => x.type === "G")?.level}
            motorOn={!!st.motor?.on} low={th.low} high={th.high} gmin={th.gmin} />
        </Safe3D>
      </section>
      <MotorQuick dev={dev} reload={reload} />
      <MeterLive status={st} motorOn={!!st.motor?.on} />
      <div className="sm-two">
        <ForecastCard smart={smart} deviceId={dev.device_id} fw={dev.fw_version} />
        <PumpHealthCard smart={smart} />
      </div>
      <ConfigPanel dev={dev} reloadDevices={reload} />
      <SiteSettings dev={dev} sensors={sensors} reload={reload} />
      <MeterSettings dev={dev} reload={reload} />
    </>
  );
}

// All of this user's devices, each removable
function DeviceList({ devices, reload }) {
  const [msg, setMsg] = useState(null);
  if (!devices.length) return null;
  async function remove(d) {
    await api(`/api/devices/${d.device_id}`, { method: "DELETE" });
    setMsg({ ok: true, text: `${d.device_id} deleted` });
    reload();
  }
  return (
    <section className="card">
      <h2>Devices</h2>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Device ID</th><th>Type</th><th>Status</th><th>Last heard</th><th /></tr></thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.device_id}>
                <td className="mono">{d.device_id}</td>
                <td>{d.kind === "motor" ? "Motor controller" : d.tank_type === "G" ? "Ground sensor" : d.tank_type === "X" ? `${tankName("X", d.settings?.label)} sensor` : "Overhead sensor"}</td>
                <td><Online on={d.online} usbAt={d.status?.usb_at} rejected={d.key_rejected} /></td>
                <td>{d.last_seen ? fmtTime(d.last_seen) : d.status?.usb_at ? `${fmtTime(d.status.usb_at)} (USB)` : "—"}</td>
                <td><ConfirmButton question={`Delete ${d.device_id}?`} detail="Its readings, history, schedules and settings go too. To use the board again, register it again." onConfirm={() => remove(d)}>Delete</ConfirmButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Msg msg={msg} />
    </section>
  );
}

function ManageAccount({ owner, reload }) {
  const nav = useNavigate();
  const [f, setF] = useState({ name: owner.name, phone: owner.phone, address: owner.address });
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState(null);
  const patch = (body, ok) => attempt(() => api(`/api/users/${owner.id}`, { method: "PATCH", body }), ok, setMsg).then(reload);
  return (
    <section className="card">
      <h2>Manage user</h2>
      <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); patch(f, "Details saved"); }}>
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <label>Address<input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
        <div><button type="submit" className="ghost">Save details</button></div>
      </form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); patch({ password: pw }, "Password reset. Give the user the new password."); setPw(""); }}>
        <input type="text" placeholder="New password (min 6)" value={pw} onChange={(e) => setPw(e.target.value)} minLength={6} required autoComplete="off" />
        <button type="submit" className="ghost">Reset password</button>
      </form>
      <div className="row">
        <button className={owner.is_active ? "danger" : ""} onClick={() => patch({ is_active: !owner.is_active }, owner.is_active ? "User disabled" : "User enabled")}>
          {owner.is_active ? "Disable user" : "Enable user"}
        </button>
        <ConfirmButton className="ghost danger-text" question={`Delete ${owner.name || owner.email}?`}
          detail="Their login, requests and schedules are deleted. Their devices go back to the unassigned list with history cleared, ready to install for someone else."
          yes="Yes, delete user" onConfirm={async () => { await api(`/api/users/${owner.id}`, { method: "DELETE" }); nav("..", { relative: "path" }); }}>Delete user</ConfirmButton>
      </div>
      <Msg msg={msg} />
    </section>
  );
}

function AddDevice({ ownerId, controllers, onDone }) {
  const [f, setF] = useState({ device_id: "", tank_type: "O", label: "", motor_ctrl_id: "", location: "" });
  const [msg, setMsg] = useState(null);
  const [key, setKey] = useState(null);
  const [avail, reloadAvail] = useLoad("/api/devices/available");   // programmed by the Developer, nobody has them yet
  const link = useUsbLink();
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState(null);
  const [showUsb, setShowUsb] = useState(false);
  const isSensor = f.device_id.toUpperCase().startsWith("SN-");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // The board plugged into this PC: ask its firmware for its ID (and type); if it doesn't answer, read the chip
  async function readUsb() {
    setReading(true); setReadNote(null);
    try {
      let id = "", how = "";
      try {
        const j = await usbLink.status({ fresh: true });
        if (j?.deviceId) { id = j.deviceId.toUpperCase(); how = `its ${j.device === "motor" ? "motor controller" : "sensor"} firmware`; }
      } catch { /* no firmware answer: fall back to the chip below */ }
      if (!id) { const r = await usbLink.readId(f.device_id.toUpperCase().startsWith("MC-") ? "motor" : "sensor"); id = r.device_id; how = "the chip (no firmware answered: check the SN- / MC- prefix)"; }
      setF((cur) => ({ ...cur, device_id: id }));
      const known = (avail || []).some((d) => d.device_id === id);
      setReadNote({ ok: true, text: `Read ${id} from ${how}.${known ? " It is in the programmed list, ready to add." : ""}` });
    } catch (e) {
      setReadNote({ ok: false, text: `${e.message} Choose the USB connection under “USB settings”, plug the board in, and try again.` });
      setShowUsb(true);
    }
    setReading(false);
  }
  async function submit(e) {
    e.preventDefault();
    const body = {
      device_id: f.device_id.trim().toUpperCase(), owner_id: ownerId, location: f.location,
      ...(isSensor ? { tank_type: f.tank_type, motor_ctrl_id: f.motor_ctrl_id || controllers[0]?.device_id || null } : {}),
    };
    const r = await attempt(async () => {
      const made = await api("/api/devices", { method: "POST", body });
      if (isSensor && f.tank_type === "X") await api(`/api/devices/${body.device_id}`, { method: "PATCH", body: { settings: { label: f.label.trim() } } });
      return made;
    }, `${body.device_id} added to this user`, setMsg);
    if (r) { setKey(r.device_key ? { id: r.device_id, key: r.device_key } : null); setF({ ...f, device_id: "" }); setReadNote(null); onDone(); reloadAvail(); }
  }
  const ready = avail || [];
  return (
    <section className="card">
      <h2>Add or correct a device</h2>
      <div className="add-dev-pick">
        <label>Programmed devices, not given to anyone yet
          <select value={ready.some((d) => d.device_id === f.device_id) ? f.device_id : ""}
            onChange={(e) => { if (e.target.value) { setF({ ...f, device_id: e.target.value }); setReadNote(null); } }}>
            <option value="">{avail == null ? "Loading…" : ready.length ? `Choose one (${ready.length} ready)` : "None ready: the Developer programs new boards"}</option>
            {ready.filter((d) => d.kind === "motor").length > 0 && (
              <optgroup label="Motor controllers">
                {ready.filter((d) => d.kind === "motor").map((d) => <option key={d.device_id} value={d.device_id}>{d.device_id}{d.fw_version ? ` · fw ${d.fw_version}` : ""}</option>)}
              </optgroup>
            )}
            {ready.filter((d) => d.kind === "sensor").length > 0 && (
              <optgroup label="Sensor nodes">
                {ready.filter((d) => d.kind === "sensor").map((d) => <option key={d.device_id} value={d.device_id}>{d.device_id}{d.fw_version ? ` · fw ${d.fw_version}` : ""}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <div className="row wrap add-dev-usb">
          <button type="button" className="ghost" onClick={readUsb} disabled={reading || !!link.busy}>
            <Icon name="usb" size={16} /> {reading ? "Reading…" : "Read from USB"}
          </button>
          <button type="button" className="small-btn" onClick={() => setShowUsb(!showUsb)}>{showUsb ? "Hide USB settings" : "USB settings"}</button>
        </div>
      </div>
      {showUsb && <UsbBar compact />}
      {readNote && <div className={`small ${readNote.ok ? "ok-text" : "warn-text"}`}>{readNote.text}</div>}
      <form className="grid-form" onSubmit={submit}>
        <label>Device ID<input className="mono" value={f.device_id} onChange={(e) => setF({ ...f, device_id: e.target.value.toUpperCase() })} placeholder="MC-E5965C or SN-E584F4" required /></label>
        {isSensor && (
          <>
            <label className="span2">Tank<TankPicker type={f.tank_type} label={f.label} onChange={(v) => setF({ ...f, ...v })} /></label>
            <label>Reports to<select value={f.motor_ctrl_id} onChange={set("motor_ctrl_id")}>
              {controllers.map((c) => <option key={c.device_id} value={c.device_id}>{c.device_id}</option>)}
            </select></label>
          </>
        )}
        <label>Location<input value={f.location} onChange={set("location")} placeholder="e.g. terrace" /></label>
        <div><button type="submit">Add device</button></div>
      </form>
      <Msg msg={msg} />
      {key && <ServerKey id={key.id} keyText={key.key} />}
    </section>
  );
}

export function ServerKey({ id, keyText }) {
  return (
    <div className="keybox">
      <strong>Server key for {id}. It is shown only once:</strong>
      <code className="mono">{keyText}</code>
      <div className="muted small">Write it down. The controller needs it to talk to this server.</div>
    </div>
  );
}

function RaiseToSupporter({ ownerId, controllers, onDone }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [msg, setMsg] = useState(null);
  async function submit(e) {
    e.preventDefault();
    const r = await attempt(() => api("/api/issues", {
      method: "POST", body: { title, description, owner_id: ownerId, controller_id: controllers[0]?.device_id || null },
    }), "Request sent to the supporters", setMsg);
    if (r) { setTitle(""); setDescription(""); onDone(); }
  }
  return (
    <form className="stack-sm request-form" onSubmit={submit}>
      <strong className="small">Can't solve it? Ask a supporter</strong>
      <input placeholder="Problem" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} />
      <textarea placeholder="What you've tried" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      <div><button type="submit" className="ghost">Raise request to supporter</button></div>
      <Msg msg={msg} />
    </form>
  );
}
