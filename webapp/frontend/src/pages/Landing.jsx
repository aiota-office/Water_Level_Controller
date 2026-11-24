// The front page: a live 3D demo, how the system works, what it does, and the four logins.
import { useEffect, useRef, useState } from "react";
import { InstallButton } from "../components/InstallApp.jsx";
import { Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import Icon from "../components/Icon.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import SiteScene, { Safe3D } from "../components/three/SiteScene.jsx";
import { ROLE_ORDER, ROLES } from "../roles.js";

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

const TICKER = ["Live 3D tanks", "LoRa radio sensors", "Automatic motor control", "Dry-run protection", "Overflow stop", "Email alerts",
  "Schedules", "Updates over Wi-Fi", "Works without the internet", "Owner · Technician · Supporter · Developer"];

const STEPS = [
  { icon: "antenna", title: "A sensor watches the tank", text: "An ultrasonic sensor on the tank lid measures the water level and sends it by LoRa radio. No cable between the tank and the controller." },
  { icon: "chip", title: "The controller decides", text: "It switches the motor ON when the overhead tank runs low and OFF when it's full, and protects the pump if the ground tank is almost empty." },
  { icon: "bolt", title: "You stay in the loop", text: "Watch the levels live, turn the motor ON or OFF from your phone, set schedules, and get an email if something needs attention." },
];

const FEATURES = [
  { icon: "tank", title: "Live in 3D", text: "Your tanks, pipe and motor drawn as they are right now. Levels update every few seconds.", wide: true, hue: "#2f9be0" },
  { icon: "wifi", title: "Works without the internet", text: "The controller runs the motor by itself. If Wi-Fi or the web app is down, your water keeps flowing.", hue: "#22a55b" },
  { icon: "shield", title: "Safety built in", text: "Stops at full. Never runs a pump on an empty ground tank. Stops a pump that runs dry.", hue: "#e08a1e" },
  { icon: "mail", title: "Alerts in your inbox", text: "Motor fault, tank almost empty, sensor gone quiet, controller offline: you hear about it first.", hue: "#e0527a" },
  { icon: "clock", title: "Schedules", text: "Run the motor at the times you choose, and Turn ON, OFF or Auto whenever you like.", hue: "#8a63e6" },
  { icon: "refresh", title: "Updates over Wi-Fi", text: "New controller software is installed remotely, and rolls back by itself if it doesn't work.", wide: true, hue: "#17a2b8" },
];

export default function Landing() {
  const { user } = useAuth();
  const demo = useDemo();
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
        <div className="lp-brand"><span className="lp-drop" aria-hidden="true" /><span>Water Level Controller</span></div>
        <nav className="lp-links" aria-label="Page sections">
          <a href="#how">How it works</a>
          <a href="#features">Features</a>
          <a href="#login">Log in</a>
        </nav>
        <div className="lp-nav-right">
          <InstallButton />
          {user && <Link className="btn ghost lp-dash" to={`/${user.role}`}>Go to my {ROLES[user.role].short} dashboard</Link>}
          <ThemeToggle />
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-text">
          <span className="lp-pill"><i className="lp-live" /> Live demo below · moving on its own</span>
          <h1>Your water, <span className="lp-grad">always in control.</span></h1>
          <p className="lp-lead">Sensors on your tanks, a controller that runs the motor by itself, and one place for owners, technicians, supporters and developers. Never wake up to an empty tank again.</p>
          <div className="lp-cta">
            <a className="lp-btn primary" href="#login">Log in <Icon name="next" size={16} /></a>
            <a className="lp-btn" href="#how">See how it works</a>
          </div>
          <div className="lp-rings">
            <Ring value={demo.overhead} label="Overhead" color="var(--water)" />
            <Ring value={demo.ground} label="Ground" color="#17a2b8" />
            <div className={`lp-motor ${demo.motorOn ? "on" : ""}`}>
              <span className="lp-motor-fan" aria-hidden="true" />
              <strong>{demo.motorOn ? "ON" : "OFF"}</strong><span>Motor</span>
            </div>
          </div>
        </div>
        <div className="lp-hero-scene">
          <div className="lp-frame">
            <Safe3D fallback={<div className="scene-fallback muted">3D preview needs WebGL.</div>}>
              <SiteScene overhead={demo.overhead} ground={demo.ground} motorOn={demo.motorOn} low={30} high={95} gmin={20} height={380} />
            </Safe3D>
          </div>
          <div className="lp-float f1"><Icon name="drop" size={16} /> {demo.motorOn ? "Tank filling" : "Tank full enough: motor resting"}</div>
          <div className="lp-float f2"><Icon name="shield" size={16} /> Pump protected</div>
        </div>
      </section>

      <div className="lp-ticker" aria-hidden="true">
        <div className="lp-ticker-track">
          {[...TICKER, ...TICKER].map((t, i) => <span key={i}><i />{t}</span>)}
        </div>
      </div>

      <section id="how" className="lp-section">
        <h2 className="reveal">How it works</h2>
        <p className="lp-sub reveal">Three parts, working together all day.</p>
        <div className="lp-steps">
          {STEPS.map((s, i) => (
            <article key={s.title} className="lp-step reveal" style={{ "--i": i }}>
              <span className="lp-step-n">{i + 1}</span>
              <span className="lp-step-icon"><Icon name={s.icon} size={26} /></span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="features" className="lp-section">
        <h2 className="reveal">Everything you need</h2>
        <p className="lp-sub reveal">Made for homes, apartments and farms.</p>
        <div className="lp-bento">
          {FEATURES.map((f, i) => (
            <article key={f.title} className={`lp-tile reveal ${f.wide ? "wide" : ""}`} style={{ "--hue": f.hue, "--i": i }} onMouseMove={glow}>
              <span className="lp-tile-icon"><Icon name={f.icon} size={24} /></span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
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

      <footer className="lp-foot">
        <span className="lp-drop small" aria-hidden="true" /> Water Level Controller · LoRa sensors · ESP32 controller · live web app
      </footer>
    </div>
  );
}
