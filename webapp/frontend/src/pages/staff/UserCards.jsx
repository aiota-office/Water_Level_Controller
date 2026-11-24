import { Link } from "react-router-dom";
import { useAuth } from "../../auth.jsx";
import Avatar from "../../components/Avatar.jsx";
import { Online } from "../../components/common.jsx";

function MiniTank({ label, level }) {
  const v = level == null || level < 0 ? null : Math.max(0, Math.min(100, level));
  return (
    <div className="mini-tank" title={`${label}: ${v == null ? "no data" : `${Math.round(v)}%`}`}>
      <div className="mini-tank-box"><div style={{ height: `${v ?? 0}%` }}><i /></div></div>
      <span>{v == null ? "—" : `${Math.round(v)}%`}</span>
      <small>{label}</small>
    </div>
  );
}

// One card per user: devices with online/offline, live level and motor state
export default function UserCards({ owners, devices, emptyText = "No users yet. Start a new installation to add one." }) {
  const { user } = useAuth();
  if (!owners || !devices) return <div className="card muted">Loading…</div>;
  if (!owners.length) return <div className="card muted">{emptyText}</div>;
  return (
    <div className="user-cards">
      {owners.map((o, i) => {
        const mine = devices.filter((d) => d.owner_id === o.id);
        const ctrls = mine.filter((d) => d.kind === "motor");
        const sensors = mine.filter((d) => d.kind === "sensor");
        const on = mine.filter((d) => d.online).length;
        const health = !mine.length ? "none" : on === mine.length ? "good" : on ? "part" : "bad";
        return (
          <Link to={`/${user.role}/users/${o.id}`} className={`card user-card health-${health} ${o.is_active ? "" : "disabled"}`} key={o.id} style={{ animationDelay: `${Math.min(i, 10) * 50}ms` }}>
            <div className="user-card-head">
              <Avatar user={o} size={40} />
              <div className="grow ellipsis">
                <strong>{o.name || o.email}</strong>
                <div className="muted small ellipsis">{o.address || o.email}</div>
              </div>
              {!o.is_active ? <span className="pill">Disabled</span> : <span className={`health-pill ${health}`}>{mine.length ? `${on}/${mine.length} online` : "No devices"}</span>}
            </div>
            {!ctrls.length && <div className="muted small">No controller yet</div>}
            {ctrls.map((c) => {
              const st = c.status || {};
              const s = st.sensors || [];
              const motorOn = c.online && st.motor?.on;
              return (
                <div className="user-ctrl" key={c.device_id}>
                  <div className="row wrap">
                    <span className="mono small">{c.device_id}</span>
                    <Online on={c.online} usbAt={st.usb_at} rejected={c.key_rejected} />
                    <span className={`motor-chip ${motorOn ? "on" : ""}`} title={c.online ? "" : "Last known state; the controller is offline"}><i />Motor {c.online ? (motorOn ? "ON" : "OFF") : st.motor ? `last ${st.motor.on ? "ON" : "OFF"}` : "—"}</span>
                  </div>
                  <div className="row">
                    <MiniTank label="Overhead" level={s.find((x) => x.type === "O")?.level} />
                    <MiniTank label="Ground" level={s.find((x) => x.type === "G")?.level} />
                  </div>
                </div>
              );
            })}
            {sensors.length > 0 && (
              <div className="sensor-chips">
                {sensors.map((x) => <span key={x.device_id} className={`sensor-chip ${x.online ? "on" : ""}`}><i />{x.device_id}</span>)}
              </div>
            )}
          </Link>
        );
      })}
    </div>
  );
}
