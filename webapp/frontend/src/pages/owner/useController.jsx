import { useEffect, useState } from "react";
import { useLoad } from "../../components/common.jsx";

const KEY = "wlc_owner_ctrl";

// The owner's motor controllers, and which one is shown (remembered across pages)
export function useController() {
  const [devices, reload] = useLoad("/api/devices?kind=motor", 15000);
  const [selected, setSelected] = useState(() => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  });
  useEffect(() => {
    if (devices && devices.length && !devices.some((d) => d.device_id === selected)) setSelected(devices[0].device_id);
  }, [devices, selected]);
  function choose(id) {
    setSelected(id);
    try { localStorage.setItem(KEY, id); } catch { /* storage blocked */ }
  }
  const dev = devices?.find((d) => d.device_id === selected) || null;
  return { devices, dev, choose, reload };
}

export function ControllerPicker({ devices, dev, choose }) {
  if (!devices || devices.length < 2) return null;
  return (
    <div className="seg">
      {devices.map((d) => (
        <button key={d.device_id} className={dev?.device_id === d.device_id ? "active" : ""} onClick={() => choose(d.device_id)}>
          {d.location || d.device_id}
        </button>
      ))}
    </div>
  );
}

export function NoController({ devices }) {
  if (!devices) return <div className="card muted">Loading…</div>;
  if (devices.length) return null;
  return <div className="card muted">No controller is linked to your account yet. Your technician adds it during installation.</div>;
}
