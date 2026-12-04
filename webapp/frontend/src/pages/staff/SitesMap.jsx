// Map of every installation (technician: their users' sites, supporter and developer: all) with online / offline,
// open alerts and a list of the sites that have no position yet.
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth.jsx";
import { PageHead, fmtTime, useLoad } from "../../components/common.jsx";

const COLOR = { ok: "#1b8a4b", alert: "#e08a1e", off: "#c0392b" };
const statusOf = (s) => (!s.online ? "off" : s.alerts > 0 ? "alert" : "ok");

// The info card shown when a dot is clicked. Built with DOM text (never HTML) because names and places are typed by people.
function siteCard(s, st, role) {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const card = el("div", "sm-card");
  const head = el("div", "sm-head");
  const who = s.owner || s.controller_id;
  head.appendChild(el("span", "sm-avatar", (who.trim()[0] || "?").toUpperCase()));
  const names = el("div", "sm-names");
  names.appendChild(el("strong", "", who));
  names.appendChild(el("span", `sm-pill sm-${st}`, s.online ? (s.alerts ? `Online · ${s.alerts} alert${s.alerts > 1 ? "s" : ""}` : "Online") : "Offline"));
  head.appendChild(names);
  card.appendChild(head);
  const rows = el("dl", "sm-rows");
  const row = (k, v, href) => {
    if (!v) return;
    rows.appendChild(el("dt", "", k));
    const dd = el("dd");
    if (href) { const a = el("a", "", v); a.href = href; dd.appendChild(a); } else dd.textContent = v;
    rows.appendChild(dd);
  };
  const tel = (s.phone || "").replace(/[^d+]/g, "");
  row("Controller", s.controller_id);
  row("Place", s.location);
  row("Phone", s.phone, tel ? `tel:${tel}` : "");
  row("Email", s.email, s.email ? `mailto:${encodeURIComponent(s.email)}` : "");
  row("Technician", s.technician);
  row("Devices", s.devices ? String(s.devices) : "");
  row("Installed", s.installed_at ? fmtTime(s.installed_at) : "");
  row("Last heard", s.last_seen ? fmtTime(s.last_seen) : s.online ? "" : "never");
  card.appendChild(rows);
  if (s.owner_id) { const a = el("a", "sm-open", "Open this user →"); a.href = `/${role}/users/${Number(s.owner_id)}`; card.appendChild(a); }
  return card;
}

export default function SitesMap() {
  const { user } = useAuth();
  const [sites] = useLoad("/api/map", 30000);
  const box = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);

  useEffect(() => {
    if (map.current || !box.current) return undefined;
    map.current = L.map(box.current, { scrollWheelZoom: true }).setView([20.5, 78.9], 5);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current || !sites) return;
    layer.current.clearLayers();
    const pts = [];
    for (const s of sites.filter((x) => x.lat != null && x.lon != null)) {
      const st = statusOf(s);
      const m = L.circleMarker([s.lat, s.lon], { radius: 11, color: "#fff", weight: 3, fillColor: COLOR[st], fillOpacity: 0.95 });
      const card = siteCard(s, st, user.role);
      m.bindPopup(card, { className: "sm-popup", minWidth: 250, maxWidth: 300 });
      m.addTo(layer.current);
      pts.push([s.lat, s.lon]);
    }
    if (pts.length) map.current.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
  }, [sites, user.role]);

  const none = (sites || []).filter((s) => s.lat == null);
  const count = (k) => (sites || []).filter((s) => statusOf(s) === k).length;
  return (
    <div className="stack">
      <PageHead title="Map of installations" sub="Every site with its controller's status. Click a dot for details." />
      <div className="map-legend">
        <span><i style={{ background: COLOR.ok }} /> Online {sites ? `(${count("ok")})` : ""}</span>
        <span><i style={{ background: COLOR.alert }} /> Online with an alert {sites ? `(${count("alert")})` : ""}</span>
        <span><i style={{ background: COLOR.off }} /> Offline {sites ? `(${count("off")})` : ""}</span>
      </div>
      <div className="map-box card"><div ref={box} className="map-canvas" /></div>
      {sites && none.length > 0 && (
        <section className="card">
          <h2>No position saved yet ({none.length})</h2>
          <p className="muted small">Open the user and, under "Site details", press "Use my current location" while you are at the site (or use the location button when creating the user).</p>
          <ul className="site-list">
            {none.map((s) => (
              <li key={s.controller_id}>
                <i style={{ background: COLOR[statusOf(s)] }} />
                <span className="grow"><strong>{s.owner || "—"}</strong> <span className="mono small muted">{s.controller_id}</span>{s.location ? <small className="muted"> · {s.location}</small> : null}</span>
                {s.owner_id && <Link to={`/${user.role}/users/${s.owner_id}`}>Open</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {sites && !sites.length && <div className="card muted">No installations yet.</div>}
    </div>
  );
}
