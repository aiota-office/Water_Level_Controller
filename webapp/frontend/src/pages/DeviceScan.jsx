// /d/<device ID>: where the QR sticker on a controller or sensor leads. Logged in, it opens the right page for that
// login (the owner's dashboard, the site page for staff, the device list for the admin and developer). Not logged in,
// it says what the device is and offers the logins (each comes back here afterwards). Nothing about the site is shown
// without a login.
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import Brand from "../components/Brand.jsx";
import Icon from "../components/Icon.jsx";

const ID = /^(MC|SN)-[A-Z0-9]{2,12}$/;

export default function DeviceScan() {
  const { deviceId = "" } = useParams();
  const id = deviceId.toUpperCase();
  const { user, checking } = useAuth();
  const [target, setTarget] = useState(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!user || !ID.test(id)) return;
    let gone = false;
    const go = (to) => { if (!gone) setTarget(to); };
    (async () => {
      if (user.role === "admin") return go(`/admin/devices?q=${encodeURIComponent(id)}`);
      if (user.role === "developer") return go(`/developer?q=${encodeURIComponent(id)}`);
      try {
        const d = await api(`/api/devices/${id}`);
        if (user.role === "owner") return go("/owner");
        if (d.owner_id) return go(`/${user.role}/users/${d.owner_id}`);
        return go(`/${user.role}/install`);
      } catch {
        if (!gone) setProblem(user.role === "owner" ? "This device isn't on your account." : "This device isn't one of yours, or it isn't registered yet.");
      }
      return undefined;
    })();
    return () => { gone = true; };
  }, [user, id]);

  if (target) return <Navigate to={target} replace />;
  const kind = id.startsWith("MC-") ? "motor controller" : id.startsWith("SN-") ? "tank sensor" : null;
  const back = encodeURIComponent(`/d/${id}`);
  return (
    <div className="scan-page">
      <div className="scan-card card">
        <Brand size="md" />
        {!ID.test(id) ? (
          <>
            <h1>Unknown code</h1>
            <p className="muted">This QR code doesn't name a JALOTA device.</p>
            <Link className="btn" to="/">Go to the home page</Link>
          </>
        ) : (
          <>
            <div className="scan-id"><Icon name={kind === "motor controller" ? "chip" : "tank"} size={22} /><code>{id}</code></div>
            <p className="muted">A JALOTA {kind}: it runs the water pump by itself from the tank levels.</p>
            {checking ? <p className="muted">Checking your login…</p> : user ? (
              problem ? <p className="warn-text">{problem}</p> : <p className="muted">Opening it…</p>
            ) : (
              <>
                <p>Log in to see its tanks and motor, or to ask for help.</p>
                <div className="scan-btns">
                  <Link className="btn" to={`/owner/login?next=${back}`}><Icon name="home" size={16} /> I own this</Link>
                  <Link className="btn ghost" to={`/technician/login?next=${back}`}><Icon name="wrench" size={16} /> Technician</Link>
                  <Link className="btn ghost" to={`/supporter/login?next=${back}`}><Icon name="inbox" size={16} /> Support</Link>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
