// Control room: a full-screen view for a TV in the office. Every site on the map (green / amber / red, a ring on the ones
// whose motor is running now), today's water and electricity, what needs a look soon, and a live feed of what happens.
// Refreshes every 10 seconds; "Full screen" hides the browser around it.
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { useLoad } from "../../components/common.jsx";
import Brand from "../../components/Brand.jsx";
import Slogan from "../../components/Slogan.jsx";
import Icon from "../../components/Icon.jsx";
import ThemeToggle from "../../components/ThemeToggle.jsx";
import { useTheme } from "../../theme.js";
import { Pager, usePaged } from "../../components/Pager.jsx";

const REFRESH_MS = 10000;
const statusOf = (s) => (!s.online ? "off" : s.critical ? "bad" : s.alerts ? "warn" : "ok");
const LABEL = { ok: "Online", warn: "Alert", bad: "Critical", off: "Offline" };

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return now;
}

function bigNumber(n, unit) {
  if (n == null) return "—";
  if (unit === "L" && n >= 10000) return [`${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}`, "kL"];
  return [Math.round(n).toLocaleString("en-IN"), unit];
}

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function ControlRoom() {
  const [data, , error] = useLoad("/api/admin/live", REFRESH_MS);
  const now = useClock();
  const watchP = usePaged(data?.watch, undefined, 3);     // 3 to a page: the panels never grow past the screen
  const feedP = usePaged(data?.feed, undefined, 5);
  const sitesP = usePaged(data?.sites, undefined, 5);
  const theme = useTheme();            // follows the app: light stays light, with a sun / moon switch in the header
  const [full, setFull] = useState(false);
  const root = useRef(null);
  const [seenAt, setSeenAt] = useState(0);
  useEffect(() => { if (data) setSeenAt(Date.now()); }, [data]);
  useEffect(() => {
    const f = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);
  useEffect(() => { document.title = "Control room · JALOTA"; return () => { document.title = "JALOTA"; }; }, []);

  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.current?.requestFullscreen?.().catch(() => {});
  }

  const t = data?.totals;
  const kpis = t ? [
    { label: "Sites online", value: [`${t.online}`, `/ ${t.sites}`], tone: t.online < t.sites ? "warn" : "ok", icon: "target" },
    { label: "Motors running now", value: [`${t.running}`, ""], tone: t.running ? "live" : "", icon: "pulse" },
    { label: "Water pumped today", value: bigNumber(t.litres_today, "L"), icon: "drop" },
    { label: "Electricity today", value: [t.kwh_today.toFixed(1), "kWh"], icon: "bolt" },
    { label: "Active alerts", value: [`${t.alerts}`, t.critical ? `${t.critical} critical` : ""], tone: t.critical ? "bad" : t.alerts ? "warn" : "ok", icon: "alert" },
  ] : [];
  const ago = seenAt ? Math.round((now.getTime() - seenAt) / 1000) : null;

  return (
    <div className={`cr-root ${theme === "dark" ? "" : "cr-light"}`} ref={root}>
      <header className="cr-top">
        <Brand size="sm" className="cr-brand" />
        <Slogan variant="side" className="slg-cr" />
        <span className="cr-title">Control room</span>
        <span className={`cr-live ${error ? "is-down" : ""}`}><i />{error ? "Connection lost" : ago == null ? "Connecting…" : ago < 3 ? "Live" : `Live · ${ago}s ago`}</span>
        <span className="cr-grow" />
        <span className="cr-clock">
          <strong>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</strong>
          <small>{now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</small>
        </span>
        <ThemeToggle className="cr-theme" />
        <button type="button" className="cr-btn" onClick={toggleFull}><Icon name="fullscreen" size={16} /> {full ? "Exit full screen" : "Full screen"}</button>
      </header>

      <section className="cr-kpis">
        {kpis.map((k) => (
          <div key={k.label} className={`cr-kpi ${k.tone ? `is-${k.tone}` : ""}`}>
            <span className="cr-kpi-label"><Icon name={k.icon} size={16} /> {k.label}</span>
            <span className="cr-kpi-value">{k.value[0]}<small>{k.value[1]}</small></span>
          </div>
        ))}
        {!t && <div className="cr-kpi"><span className="cr-kpi-label">{error || "Loading…"}</span></div>}
      </section>

      <main className="cr-main">
        <section className="cr-panel cr-map-panel">
          <SiteMap sites={data?.sites} />
          <div className="cr-legend">
            {["ok", "warn", "bad", "off"].map((k) => <span key={k}><i className={`cr-dot is-${k}`} />{LABEL[k]}</span>)}
            <span><i className="cr-dot is-ok is-running" />Motor running</span>
          </div>
        </section>

        <aside className="cr-side">
          <section className="cr-panel">
            <h2><Icon name="eye" size={16} /> Needs a look</h2>
            {!data ? <div className="cr-muted">…</div> : !data.watch.length ? <div className="cr-muted">Nothing right now. Every pump and tank looks fine.</div> : (
              <ul className="cr-watch">
                {watchP.pageRows.map((w, i) => (
                  <li key={`${w.controller_id}-${i}`} className={`is-${w.level}`}>
                    <strong>{w.owner}</strong><span>{w.text}</span><code>{w.controller_id}</code>
                  </li>
                ))}
              </ul>
            )}
            <Pager p={watchP} noun="sites" />
          </section>
          <section className="cr-panel cr-feed-panel">
            <h2><Icon name="clock" size={16} /> Live feed</h2>
            {!data ? <div className="cr-muted">…</div> : !data.feed.length ? <div className="cr-muted">Nothing has happened in the last 12 hours.</div> : (
              <ul className="cr-feed">
                {feedP.pageRows.map((e) => (
                  <li key={`${e.kind}-${e.controller_id}-${e.at}`} className={`is-${e.kind}`}>
                    <time>{time(e.at)}</time><span className="cr-feed-dot" /><span><strong>{e.site}</strong> {e.text}</span>
                  </li>
                ))}
              </ul>
            )}
            <Pager p={feedP} noun="events" />
          </section>
        </aside>
      </main>

      <div className="cr-sites-wrap">
      <section className="cr-sites">
        {sitesP.pageRows.map((s) => {
          const st = statusOf(s);
          return (
            <div key={s.controller_id} className={`cr-site is-${st} ${s.running ? "is-running" : ""}`}>
              <div className="cr-site-head"><i className={`cr-dot is-${st} ${s.running ? "is-running" : ""}`} /><strong>{s.owner || s.controller_id}</strong></div>
              <div className="cr-tanks">
                <Tank label="Overhead" v={s.overhead} />
                <Tank label="Ground" v={s.ground} />
              </div>
              <div className="cr-site-foot">
                <span>{s.running ? "Motor running" : s.online ? "Motor off" : "Offline"}</span>
                {s.pump_score != null && <span className={`cr-pump is-${s.pump_status}`}>Pump {s.pump_score}</span>}
              </div>
            </div>
          );
        })}
        {data && !data.sites.length && <div className="cr-muted">No installations yet.</div>}
      </section>
      <Pager p={sitesP} noun="installations" />
      </div>
    </div>
  );
}

function Tank({ label, v }) {
  return (
    <div className="cr-tank" title={`${label} tank ${v == null ? "no reading" : `${v}%`}`}>
      <span className="cr-tank-bar"><span style={{ height: `${v == null ? 0 : Math.max(2, Math.min(100, v))}%` }} /></span>
      <small>{label}</small><b>{v == null ? "—" : `${Math.round(v)}%`}</b>
    </div>
  );
}

// The map: dark tiles, one dot per site, a pulsing ring on the ones running their motor
function SiteMap({ sites }) {
  const box = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const fitted = useRef(false);
  useEffect(() => {
    if (map.current || !box.current) return undefined;
    map.current = L.map(box.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: true }).setView([22.5, 79], 5);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors", className: "cr-tiles" }).addTo(map.current);
    L.control.zoom({ position: "bottomright" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    if (!map.current || !sites) return;
    layer.current.clearLayers();
    const pts = [];
    for (const s of sites.filter((x) => x.lat != null && x.lon != null)) {
      const st = statusOf(s);
      const icon = L.divIcon({ className: "", html: `<span class="cr-pin is-${st} ${s.running ? "is-running" : ""}"><i></i></span>`, iconSize: [22, 22], iconAnchor: [11, 11] });
      const m = L.marker([s.lat, s.lon], { icon, keyboard: false });
      const tip = document.createElement("div");      // text only: names and places are typed by people
      const b = document.createElement("strong"); b.textContent = s.owner || s.controller_id; tip.appendChild(b);
      const line = document.createElement("div");
      line.textContent = `${s.controller_id} · ${LABEL[st]}${s.running ? " · motor running" : ""}${s.overhead != null ? ` · tank ${Math.round(s.overhead)}%` : ""}`;
      tip.appendChild(line);
      m.bindTooltip(tip, { direction: "top", offset: [0, -10], className: "cr-tip" });
      m.addTo(layer.current);
      pts.push([s.lat, s.lon]);
    }
    if (pts.length && !fitted.current) {
      map.current.fitBounds(pts, { padding: [60, 60], maxZoom: 12 });
      fitted.current = true;
    }
  }, [sites]);
  return <div ref={box} className="cr-map" />;
}
