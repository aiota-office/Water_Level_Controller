// The front page: the live 3D digital twin and India map, the four logins, how JALOTA works, features, who it is for and the FAQ.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import Brand, { BrandStack } from "../components/Brand.jsx";
import Icon from "../components/Icon.jsx";
import IndiaImpact from "../components/IndiaImpact.jsx";
import { InstallButton } from "../components/InstallApp.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import SiteScene, { Safe3D } from "../components/three/SiteScene.jsx";
import { ROLE_ORDER, ROLES } from "../roles.js";
import { useSiteStats } from "../siteStats.js";

const ROLE_ICON = { owner: "home", technician: "plus", supporter: "inbox", developer: "chip" };

// Demo cycle for the hero: overhead tank fills while the motor runs, then rests.
function useDemo() {
  const [d, setD] = useState({ overhead: 28, ground: 80, motorOn: true });
  useEffect(() => {
    const t = setInterval(() => {
      setD((x) => {
        if (x.motorOn) {
          const oh = Math.min(95, x.overhead + 6);
          return { overhead: oh, ground: Math.max(30, x.ground - 2), motorOn: oh < 95 };
        }
        const oh = Math.max(25, x.overhead - 4);
        return { overhead: oh, ground: Math.min(85, x.ground + 1), motorOn: oh <= 25 };
      });
    }, 900);
    return () => clearInterval(t);
  }, []);
  return d;
}

// Things fade and slide in as they scroll into view (skipped when the visitor prefers less motion)
function useReveal(root) {
  useEffect(() => {
    const els = root.current ? [...root.current.querySelectorAll(".reveal")] : [];
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { els.forEach((e) => e.classList.add("in")); return undefined; }
    // Reveal everything that is on screen or already above it (a jump to "#login" must not leave blank sections behind)
    let queued = false;
    const check = () => {
      queued = false;
      const edge = window.innerHeight * 0.92;
      for (const e of els) if (!e.classList.contains("in") && e.getBoundingClientRect().top < edge) e.classList.add("in");
    };
    const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(check); } };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); };
  }, [root]);
}

// A soft light that follows the pointer across a card
const glow = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
};

function Ring({ value, label, color }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <div className="lp-ring">
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle className="lp-ring-bg" cx="40" cy="40" r={r} />
        <circle className="lp-ring-fg" cx="40" cy="40" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} style={{ stroke: color }} />
      </svg>
      <div className="lp-ring-num"><strong>{Math.round(value)}<small>%</small></strong><span>{label}</span></div>
    </div>
  );
}


const TICKER = ["Live 3D digital twin", "LoRa radio sensors", "Automatic pump control", "Dry-run protection", "Overflow stop", "Email alerts",
  "Schedules", "Updates over Wi-Fi", "Works without the internet", "Owner · Technician · Supporter · Developer"];

// ---------- how it works: five stages, from the tank lid to your phone ----------
const FLOW = [
  { icon: "gauge", name: "Sense", title: "A sensor watches every tank",
    text: "A sensor on each tank lid keeps watch over the water and turns what it sees into a level you can read at a glance: a simple percentage, updated all day.",
    points: ["One sensor per tank, ground and overhead", "A fresh reading every few seconds", "Non-contact: nothing sits in the water"] },
  { icon: "antenna", name: "Send", title: "The level travels by radio",
    text: "Each sensor sends its reading over LoRa, a long-range, low-power radio, straight to the controller. There is no cable between the tank and the pump room.",
    points: ["No Wi-Fi needed at the tank", "Level and signal quality in every message", "Keeps working when the internet is down"] },
  { icon: "chip", name: "Decide", title: "The controller makes the call",
    text: "It compares both tanks with the low and full levels you set, and switches the motor on its own. All of this happens on the controller, not in the cloud.",
    points: ["Starts when the overhead tank runs low, stops when it is full", "Will not run on an empty ground tank, and stops a pump that runs dry", "Carries on if Wi-Fi or the web app is offline"] },
  { icon: "bolt", name: "Pump", title: "Your pump starts and stops",
    text: "A relay switches a small motor directly, or the coil of a contactor or starter for a bigger one. Schedules and manual control use the same path.",
    points: ["Direct, contactor or starter wiring", "ON, OFF or Auto from the app", "Schedules run at the times you choose"] },
  { icon: "mobile", name: "Watch", title: "You see everything, anywhere",
    text: "Over Wi-Fi the controller reports to the JALOTA web app: live levels, a 3D digital twin of your site, alerts, and remote control from your phone.",
    points: ["Install it on your home screen like an app", "Alerts by email (and SMS where set up)", "Controller software updates over Wi-Fi"] },
];

// A small picture for each stage, driven by the same live demo as the hero
function FlowVisual({ step, demo }) {
  if (step === 0) {
    return (
      <div className="hv hv-sense" aria-hidden="true">
        <span className="hv-puck" /><span className="hv-beam" />
        <div className="hv-tank"><i style={{ height: `${demo.overhead}%` }} /></div>
        <b>{Math.round(demo.overhead)}%</b>
      </div>
    );
  }
  if (step === 1) {
    return (
      <div className="hv hv-send" aria-hidden="true">
        <span className="hv-node"><Icon name="gauge" size={26} /></span>
        <span className="hv-link"><i /><i /><i /><u /></span>
        <span className="hv-node"><Icon name="chip" size={26} /></span>
      </div>
    );
  }
  if (step === 2) {
    return (
      <div className="hv hv-decide" aria-hidden="true">
        <div className="hv-scale">
          <i style={{ width: `${demo.overhead}%` }} />
          <span className="m low" style={{ left: "30%" }}>Start</span>
          <span className="m high" style={{ left: "95%" }}>Full</span>
        </div>
        <div className={`hv-chip ${demo.motorOn ? "on" : ""}`}>{demo.motorOn ? "Tank low or filling: motor ON" : "Tank full enough: motor OFF"}</div>
      </div>
    );
  }
  if (step === 3) {
    return (
      <div className="hv hv-pump" aria-hidden="true">
        <span className={`hv-fan ${demo.motorOn ? "on" : ""}`} />
        <div className="hv-modes"><span>Direct</span><span>Contactor</span><span>Starter</span></div>
      </div>
    );
  }
  return (
    <div className="hv hv-watch" aria-hidden="true">
      <div className="hv-phone">
        <span className="hv-notch" />
        <div className="hv-phone-rings"><Ring value={demo.overhead} label="Overhead" color="var(--water)" /><Ring value={demo.ground} label="Ground" color="#17a2b8" /></div>
        <div className="hv-toast"><Icon name="mail" size={14} /> {demo.motorOn ? "Motor started: tank low" : "Tank full: motor stopped"}</div>
      </div>
    </div>
  );
}

function HowItWorks({ demo }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const box = useRef(null);
  const resume = useRef(0);

  useEffect(() => {      // only run while the section is on screen
    if (!box.current || !("IntersectionObserver" in window)) { setVisible(true); return undefined; }
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.25 });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || paused) return undefined;
    const id = setInterval(() => setActive((a) => (a + 1) % FLOW.length), 5200);
    return () => clearInterval(id);
  }, [visible, paused, active]);

  function pick(i) {          // a click takes over for a while, then the tour carries on by itself
    setActive(i); setPaused(true);
    clearTimeout(resume.current);
    resume.current = setTimeout(() => setPaused(false), 15000);
  }
  useEffect(() => () => clearTimeout(resume.current), []);

  const s = FLOW[active];
  return (
    <div className="hw reveal" ref={box} onMouseEnter={() => setPaused(true)} onMouseLeave={() => { clearTimeout(resume.current); setPaused(false); }}>
      <ol className="hw-track" style={{ "--p": active / (FLOW.length - 1) }}>
        <li className="hw-line" aria-hidden="true"><i /></li>
        {FLOW.map((f, i) => (
          <li key={f.name}>
            <button type="button" className={`hw-node ${i === active ? "active" : ""} ${i < active ? "done" : ""}`} onClick={() => pick(i)} aria-pressed={i === active}>
              <span className="hw-dot"><Icon name={f.icon} size={24} /></span>
              <span className="hw-name"><small>{i + 1}</small>{f.name}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="hw-panel" key={active}>
        <div className="hw-copy">
          <h3>{s.title}</h3>
          <p>{s.text}</p>
          <ul>{s.points.map((p) => <li key={p}><Icon name="check" size={16} />{p}</li>)}</ul>
        </div>
        <FlowVisual step={active} demo={demo} />
      </div>
    </div>
  );
}

// ---------- feature cards: each one carries a small live picture ----------
const FEATURES = [
  { id: "twin", icon: "tank", tag: "Digital twin", title: "See your site breathe",
    text: "A live 3D twin of your tanks, pipes and pump. Owners watch the water move; technicians check an installation from the office instead of driving out.", hue: "#2f9be0" },
  { id: "auto", icon: "wifi", tag: "Works offline", title: "Smart enough to work alone",
    text: "Router off? Internet gone? The controller keeps deciding on site, so your water never waits for a connection.", hue: "#22a55b" },
  { id: "safe", icon: "shield", tag: "Protection", title: "A safety net that never sleeps",
    text: "Stops at full. Will not start on an empty ground tank. Shuts down a pump that runs dry.", hue: "#e08a1e" },
  { id: "alert", icon: "mail", tag: "Alerts", title: "Hear it before you see it",
    text: "Motor fault, low tank, a quiet sensor or an offline controller: the alert reaches you first, not a neighbour's complaint.", hue: "#e0527a" },
  { id: "clock", icon: "clock", tag: "Control", title: "Your pump, on your clock",
    text: "Schedule the hours that suit you, or switch ON, OFF or Auto from your phone. Share view-only or full control with family.", hue: "#8a63e6" },
  { id: "ota", icon: "refresh", tag: "Over the air", title: "Always the latest, never a gamble",
    text: "New controller software installs over Wi-Fi, proves it works, and rolls back by itself if it does not. The app tells you when it has an update too.", hue: "#17a2b8" },
];

function FeatureVisual({ id }) {
  if (id === "twin") {
    const wins = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) wins.push(<rect key={`${r}${c}`} className="tw-win" style={{ "--d": `${(r * 3 + c) * 0.35}s` }} x={157 + c * 19} y={34 + r * 15} width="11" height="8" rx="1.5" />);
    return (
      <svg className="fv fv-twin" viewBox="0 0 260 124" aria-hidden="true">
        <rect className="tw-ground" x="0" y="100" width="260" height="24" />
        <rect className="tw-ug" x="12" y="102" width="70" height="20" rx="3" />
        <rect className="tw-ug-water" x="14" y="108" width="66" height="12" rx="2" />
        <path className="tw-pipe" d="M82 110 H116 V22 H168" />
        <rect className="tw-pump" x="96" y="92" width="26" height="14" rx="4" />
        <rect className="tw-bldg" x="150" y="28" width="68" height="72" rx="3" />
        {wins}
        <rect className="tw-tank" x="166" y="8" width="36" height="22" rx="5" />
        <rect className="tw-tank-water" x="168" y="12" width="32" height="16" rx="3" />
      </svg>
    );
  }
  if (id === "auto") {
    return (
      <div className="fv fv-auto" aria-hidden="true">
        <span className="fv-chip off"><Icon name="wifi" size={16} /> Internet off</span>
        <span className="fv-arrow"><i /></span>
        <span className="fv-chip on"><Icon name="bolt" size={16} /> Pump still running</span>
      </div>
    );
  }
  if (id === "safe") {
    return (
      <ul className="fv fv-safe" aria-hidden="true">
        {["Tank full: motor stops", "Ground tank empty: no start", "Pump runs dry: shutdown"].map((t, i) => (
          <li key={t} style={{ "--d": `${i * 1.6}s` }}><span><Icon name="check" size={14} /></span>{t}</li>
        ))}
      </ul>
    );
  }
  if (id === "alert") {
    return (
      <div className="fv fv-toasts" aria-hidden="true">
        {[["Tank low · 22%", "drop"], ["Motor fault", "alert"], ["Sensor quiet · 12 min", "antenna"]].map(([t, ic], i) => (
          <span key={t} className="fv-toast" style={{ "--d": `${i * 2.2}s` }}><Icon name={ic} size={15} /> {t}</span>
        ))}
      </div>
    );
  }
  if (id === "clock") {
    return (
      <div className="fv fv-clock" aria-hidden="true">
        <div className="fv-day"><i style={{ left: "25%", width: "6%" }} /><i style={{ left: "50%", width: "5%" }} /><i style={{ left: "76%", width: "8%" }} /><b /></div>
        <div className="fv-day-scale"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
        <div className="fv-seg"><span>ON</span><span>OFF</span><span className="on">AUTO</span></div>
      </div>
    );
  }
  return (
    <div className="fv fv-ota" aria-hidden="true">
      <div className="fv-ver"><span>0.3.12</span><Icon name="next" size={14} /><span>0.3.13</span></div>
      <div className="fv-bar"><i /></div>
      <div className="fv-steps"><span>Downloading</span><span>Checking</span><span>Running well</span></div>
      <span className="fv-chip on"><Icon name="shield" size={14} /> Rollback ready</span>
    </div>
  );
}

// ---------- who it is for: a small scene and a handful of things you get ----------
const WHO = [
  { id: "apt", tag: "Apartments and societies", title: "One tank. Fifty flats. Zero overflow.",
    text: "Keep the shared overhead tank full without anyone going up to the roof. The committee, the caretaker and the technician all look at the same live picture.",
    chips: ["Shared tank, one view", "Overflow stop", "Technician access"] },
  { id: "home", tag: "Independent homes", title: "No more climbing up to check the tank.",
    text: "See both tanks from the sofa, let the pump follow its own timetable, and add family members who can watch or take control.",
    chips: ["Both tanks at a glance", "Schedules", "Family access"] },
  { id: "farm", tag: "Farms and campuses", title: "Tanks out of sight, never out of mind.",
    text: "Radio sensors report from wherever the tank stands, so there is no cable to trench between the tank and the pump house.",
    chips: ["Radio, no trenching", "Far-off tanks", "Alerts by email"] },
];

function WhoArt({ id }) {
  const win = (x, y, k) => <rect key={k} className="wa-win" style={{ "--d": `${(k % 7) * 0.5}s` }} x={x} y={y} width="7" height="8" rx="1" />;
  if (id === "apt") {
    const w = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) w.push(win(96 + c * 14, 52 + r * 17, r * 3 + c));
    const w2 = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) w2.push(win(160 + c * 13, 70 + r * 17, 20 + r * 4 + c));
    return (
      <svg viewBox="0 0 300 150" aria-hidden="true">
        <rect className="wa-sky" width="300" height="150" />
        <circle className="wa-sun" cx="248" cy="30" r="13" />
        <rect className="wa-b1" x="88" y="44" width="56" height="94" rx="3" />
        <rect className="wa-b2" x="152" y="62" width="62" height="76" rx="3" />
        {w}{w2}
        <rect className="wa-tank" x="104" y="26" width="24" height="18" rx="4" />
        <path className="wa-drop" d="M116 6 q5 8 0 11 q-5 -3 0 -11z" />
        <rect className="wa-ground" x="0" y="138" width="300" height="12" />
      </svg>
    );
  }
  if (id === "home") {
    return (
      <svg viewBox="0 0 300 150" aria-hidden="true">
        <rect className="wa-sky" width="300" height="150" />
        <circle className="wa-sun" cx="52" cy="32" r="13" />
        <rect className="wa-b1" x="96" y="70" width="108" height="68" rx="3" />
        <path className="wa-roof" d="M86 72 L150 34 L214 72z" />
        <rect className="wa-tank" x="168" y="30" width="22" height="16" rx="4" />
        <path className="wa-drop" d="M179 10 q5 8 0 11 q-5 -3 0 -11z" />
        {win(114, 88, 1)}{win(134, 88, 2)}{win(172, 88, 3)}
        <rect className="wa-door" x="146" y="106" width="16" height="32" rx="2" />
        <circle className="wa-tree" cx="232" cy="112" r="20" />
        <rect className="wa-trunk" x="229" y="124" width="6" height="14" />
        <rect className="wa-ground" x="0" y="138" width="300" height="12" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 300 150" aria-hidden="true">
      <rect className="wa-sky" width="300" height="150" />
      <circle className="wa-sun" cx="246" cy="30" r="13" />
      <path className="wa-hill" d="M0 112 Q70 74 150 104 T300 98 V150 H0z" />
      {[0, 1, 2, 3].map((k) => <path key={k} className="wa-row" d={`M${20 + k * 38} 150 L${96 + k * 20} 108`} />)}
      <g>
        <rect className="wa-tank" x="190" y="58" width="34" height="28" rx="6" />
        <path className="wa-leg" d="M194 86 L190 128 M220 86 L224 128 M207 86 V128" />
        <path className="wa-drop" d="M207 38 q5 8 0 11 q-5 -3 0 -11z" />
      </g>
      <rect className="wa-b2" x="116" y="110" width="40" height="28" rx="3" />
      <path className="wa-roof" d="M110 112 L136 94 L162 112z" />
      <rect className="wa-ground" x="0" y="138" width="300" height="12" />
      <path className="wa-pipe" d="M156 124 H207 V86" />
    </svg>
  );
}

const FAQ = [
  ["What happens if the internet goes down?", "Nothing changes for your water. The controller runs the motor on its own from the levels it receives by radio. The app simply catches up when Wi-Fi returns."],
  ["Do I need cables between the tank and the pump room?", "No. Each tank sensor talks to the controller over LoRa radio, so only the sensor's own power is needed at the tank."],
  ["Can I switch the pump from my phone?", "Yes: ON, OFF or Auto, plus schedules. The owner can also add family members who can only look, or who can control the motor too."],
  ["Who can see and change what?", "There are four logins. Owners see their own site. Technicians install and configure the sites they set up. Supporters help with the cases a technician cannot solve. Developers build and send firmware."],
  ["How does it stay up to date?", "Controller software is installed over Wi-Fi and goes back to the previous version if the new one does not start. The app shows a red dot on Profile when a newer version is ready, with an Update now button."],
  ["Does it work on my phone?", "Yes. Open JALOTA in your phone's browser and add it to the home screen. It then opens full-screen like any other app."],
];

// One of the six feature cards: short until it is tapped, then it opens to show the text and its little picture.
// (The open state is an attribute, not a class: the scroll-reveal adds its own class to this element and React must not wipe it.)
function FeatureCard({ f, i }) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);
  return (
    <article className="lp-tile lp-tile-x reveal" style={{ "--hue": f.hue, "--i": i }} data-open={open ? "" : undefined} onMouseMove={glow} onClick={toggle}>
      <h3 className="lp-tile-h">
        <button type="button" className="lp-tile-head" aria-expanded={open} aria-controls={`feat-${f.id}`} onClick={(e) => { e.stopPropagation(); toggle(); }}>
          <span className="lp-tile-icon"><Icon name={f.icon} size={22} /></span>
          <span className="lp-tile-titles"><span className="lp-tile-tag">{f.tag}</span><span className="lp-tile-title">{f.title}</span></span>
          <span className="lp-tile-plus" aria-hidden="true" />
        </button>
      </h3>
      <div className="lp-tile-more" id={`feat-${f.id}`}>
        <div className="lp-tile-more-in">
          <p>{f.text}</p>
          <FeatureVisual id={f.id} />
        </div>
      </div>
    </article>
  );
}

// The three-line menu in the top bar: the parts of the page, and the main Log in button
function LandingMenu({ user }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null), btn = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div className="lp-menu" ref={box} data-open={open ? "" : undefined}>
      <button type="button" ref={btn} className="theme-btn lp-burger" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="lp-menu-panel" onClick={() => setOpen((o) => !o)}>
        <span /><span /><span />
      </button>
      <nav id="lp-menu-panel" className="lp-menu-panel" aria-label="Page sections">
        <a href="#how" onClick={close}>How it works</a>
        <a href="#features" onClick={close}>Features</a>
        <a href="#faq" onClick={close}>FAQ</a>
        {user
          ? <Link className="btn lp-menu-main" to={`/${user.role}`} onClick={close}>Go to my dashboard</Link>
          : <a className="btn lp-menu-main" href="#login" onClick={close}>Log in</a>}
      </nav>
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  const demo = useDemo();
  const siteStats = useSiteStats();               // the admin's figures once saved, else the built-in samples
  const stat = (id) => siteStats.items.find((s) => s.id === id);
  const root = useRef(null);
  useReveal(root);
  return (
    <div className="lp" ref={root}>
      {/* moving background: glowing blobs and rising bubbles */}
      <div className="lp-bg" aria-hidden="true">
        <i className="blob b1" /><i className="blob b2" /><i className="blob b3" />
        {Array.from({ length: 16 }, (_, i) => (
          <span key={i} className="bubble" style={{ "--x": `${(i * 37 + 11) % 100}%`, "--s": `${6 + ((i * 7) % 16)}px`, "--d": `${9 + ((i * 5) % 9)}s`, "--t": `${-((i * 3) % 14)}s` }} />
        ))}
      </div>

      <header className="lp-nav">
        <a className="lp-brand" href="#top" aria-label="JALOTA home"><Brand /></a>
        <div className="lp-nav-right">
          <InstallButton />
          {user && <Link className="btn ghost lp-dash" to={`/${user.role}`}>Go to my {ROLES[user.role].short} dashboard</Link>}
          <ThemeToggle />
          <LandingMenu user={user} />
        </div>
      </header>

      <section className="lp-hero" id="top">
        <div className="lp-hero-text">
          <h1 className="sr-only">JALOTA: smart water level control, spreading across India</h1>
          <IndiaImpact installations={stat("installations")} water={stat("water")} energy={stat("energy")} sample={siteStats.sample} />
        </div>
        <div className="lp-hero-scene">
          <div className="lp-frame">
            <Safe3D fallback={<div className="scene-fallback muted">3D preview needs WebGL.</div>}>
              <SiteScene overhead={demo.overhead} ground={demo.ground} motorOn={demo.motorOn} low={30} high={95} gmin={20} height={420} />
            </Safe3D>
          </div>
          <div className="lp-float f1"><Icon name="drop" size={16} /> {demo.motorOn ? "Tank filling" : "Tank full enough: motor resting"}</div>
          <div className="lp-float f2"><Icon name="shield" size={16} /> Pump protected</div>
          <p className="lp-caption">A live digital twin of an apartment site. Drag to turn the view; levels and flow follow the real water.</p>
        </div>
      </section>

      <section id="login" className="lp-section">
        <h2 className="reveal">Choose your login</h2>
        <p className="lp-sub reveal">Each login opens only its own pages.</p>
        <div className="lp-roles" aria-label="Choose your login">
          {ROLE_ORDER.map((role, i) => (
            <Link key={role} to={`/${role}/login`} className="lp-role reveal" style={{ "--role": ROLES[role].color, "--i": i }} onMouseMove={glow}>
              <span className="lp-role-icon"><Icon name={ROLE_ICON[role]} size={26} /></span>
              <span className="lp-role-title">{ROLES[role].label}</span>
              <span className="lp-role-text">{ROLES[role].tagline}</span>
              <span className="lp-role-go">Log in <Icon name="next" size={14} /></span>
            </Link>
          ))}
        </div>
      </section>

      <div className="lp-ticker" aria-hidden="true">
        <div className="lp-ticker-track">
          {[...TICKER, ...TICKER].map((t, i) => <span key={i}><i />{t}</span>)}
        </div>
      </div>

      <section id="how" className="lp-section">
        <h2 className="reveal">How JALOTA works</h2>
        <p className="lp-sub reveal">From the tank lid to your phone in five steps. Tap a step, or let it play.</p>
        <HowItWorks demo={demo} />

      </section>

      <section id="features" className="lp-section">
        <h2 className="reveal">Built for reliable water</h2>
        <p className="lp-sub reveal">Everything a pump needs to stay safe, and everything you need to trust it.</p>
        <div className="lp-bento">
          {FEATURES.map((f, i) => <FeatureCard key={f.id} f={f} i={i} />)}
        </div>
      </section>

      <section id="who" className="lp-section">
        <h2 className="reveal">Made for every kind of site</h2>
        <p className="lp-sub reveal">The same sensors and controller, whether it is one house or a whole society.</p>
        <div className="lp-who">
          {WHO.map((w, i) => (
            <article key={w.id} className="lp-who-card reveal" style={{ "--i": i }}>
              <div className="lp-who-art"><WhoArt id={w.id} /></div>
              <span className="lp-who-tag">{w.tag}</span>
              <h3>{w.title}</h3>
              <p>{w.text}</p>
              <ul className="lp-who-chips">{w.chips.map((c) => <li key={c}><Icon name="check" size={14} />{c}</li>)}</ul>
            </article>
          ))}
        </div>
      </section>

      <section id="faq" className="lp-section">
        <h2 className="reveal">Questions, answered</h2>
        <p className="lp-sub reveal">The things people ask before they trust a pump to software.</p>
        <div className="lp-faq">
          {FAQ.map(([q, a], i) => (
            <details key={q} className="lp-faq-item reveal" style={{ "--i": i }}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className="lp-foot">
        <BrandStack className="lp-foot-logo" />
        <p>Smart water level control · LoRa sensors · ESP32 controller · live web app</p>
      </footer>
    </div>
  );
}
