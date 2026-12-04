// The footer of the home page and the policy pages, in three bands:
//   1. four aligned columns: the logo and a line about JALOTA, quick links, policies, contact details
//   2. a slim "send us a question" bar that opens the question form (questions go to Admin > Enquiries)
//   3. the copyright line
// The contact details are the ones the admin typed in Settings; nothing is made up.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import Brand from "./Brand.jsx";
import Slogan, { SloganLine } from "./Slogan.jsx";
import { useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";

const TOPICS = [
  ["general", "A general question"], ["buy", "I want to buy JALOTA"], ["install", "Installation or a visit"],
  ["support", "Help with my system"], ["partner", "Partnership or dealer"],
];
const digits = (s) => String(s || "").replace(/[^\d+]/g, "");

export default function SiteFooter() {
  const [c] = useLoad("/api/public/contact");
  const has = c && (c.phone || c.whatsapp || c.email || c.address || c.hours);
  const [open, setOpen] = useState(false);
  // the floating "Ask us" button (and any #ask link) opens the form
  useEffect(() => {
    const check = () => { if (window.location.hash === "#ask") setOpen(true); };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);
  return (
    <footer className="sf" id="contact">
      <div className="slg-head">
        <Slogan variant="foot" />
        <SloganLine />
      </div>
      <div className="sf-top">
        <div className="sf-col sf-brand">
          <div className="sf-logo"><Brand /></div>
          <p>Smart water level control for homes, apartments and farms: LoRa tank sensors, an ESP32 pump controller and a live web app.</p>
        </div>

        <nav className="sf-col" aria-labelledby="sf-h-links">
          <h3 className="sf-head" id="sf-h-links">Quick links</h3>
          <ul className="sf-list">
            <li><a href="/#how">How it works</a></li>
            <li><a href="/#features">Features</a></li>
            <li><a href="/#faq">FAQ</a></li>
            <li><a href="/#login">Log in</a></li>
          </ul>
        </nav>

        <nav className="sf-col" aria-labelledby="sf-h-policies">
          <h3 className="sf-head" id="sf-h-policies">Policies</h3>
          <ul className="sf-list">
            <li><Link to="/privacy">Privacy Policy</Link></li>
            <li><Link to="/terms">Terms of Use</Link></li>
            <li><Link to="/cookies">Cookies and storage</Link></li>
          </ul>
        </nav>

        <div className="sf-col">
          <h3 className="sf-head">Contact us</h3>
          {has ? (
            <ul className="sf-list sf-contact">
              {c.address && <li><Icon name="home" size={15} /><span className="sf-address">{c.address}</span></li>}
              {c.email && <li><Icon name="mail" size={15} /><a href={`mailto:${c.email}`}>{c.email}</a></li>}
              {c.phone && <li><Icon name="phone" size={15} /><a href={`tel:${digits(c.phone)}`}>{c.phone}</a></li>}
              {c.whatsapp && <li><Icon name="chat" size={15} /><a href={`https://wa.me/${digits(c.whatsapp).replace(/^\+/, "")}`} target="_blank" rel="noreferrer">WhatsApp {c.whatsapp}</a></li>}
              {c.hours && <li><Icon name="clock" size={15} /><span>{c.hours}</span></li>}
            </ul>
          ) : <p>Our phone number and address will be shown here soon.</p>}
        </div>
      </div>

      <section className="sf-ask" id="ask" aria-labelledby="sf-h-ask">
        <div className="sf-ask-bar">
          <span id="sf-h-ask">Questions about buying, installing or using JALOTA?</span>
          <button type="button" className="sf-ask-btn" aria-expanded={open} aria-controls="sf-ask-form" onClick={() => setOpen(!open)}>
            <Icon name="chat" size={15} /> {open ? "Close" : "Send us a question"}
          </button>
        </div>
        {open && <div id="sf-ask-form"><EnquiryForm /></div>}
      </section>

      <div className="sf-bottom">
        <span>© {new Date().getFullYear()} JALOTA. All rights reserved.</span>
        <span className="sf-bottom-links"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/cookies">Cookies</Link></span>
      </div>
    </footer>
  );
}

function EnquiryForm() {
  const [f, setF] = useState({ name: "", contact: "", topic: "general", message: "", website: "" });
  const [state, setState] = useState({ busy: false, error: "", sent: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    setState({ busy: true, error: "", sent: "" });
    try {
      await api("/api/public/enquiries", { method: "POST", body: f });
      setState({ busy: false, error: "", sent: f.contact.trim() });
      setF({ name: "", contact: "", topic: "general", message: "", website: "" });
    } catch (err) {
      setState({ busy: false, error: err.message || "Could not send. Please try again.", sent: "" });
    }
  }
  if (state.sent) {
    return (
      <div className="sf-thanks" role="status">
        <Icon name="check" size={22} />
        <div><strong>Thank you, we got it.</strong><p>We will reply on {state.sent}.</p>
          <button type="button" className="sf-link-btn" onClick={() => setState({ busy: false, error: "", sent: "" })}>Send another question</button></div>
      </div>
    );
  }
  return (
    <form className="sf-form" onSubmit={submit}>
      <label>Your name<input value={f.name} onChange={set("name")} required minLength={2} maxLength={120} autoComplete="name" /></label>
      <label>Phone or email<input value={f.contact} onChange={set("contact")} required minLength={5} maxLength={200} autoComplete="email" placeholder="Where we can reach you" /></label>
      <label className="sf-wide">About<select value={f.topic} onChange={set("topic")}>{TOPICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="sf-wide">Your question<textarea value={f.message} onChange={set("message")} required minLength={10} maxLength={2000} rows={3} /></label>
      <input className="sf-trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website} onChange={set("website")} name="website" />
      {state.error && <div className="msg error sf-wide" role="alert">{state.error}</div>}
      <div className="sf-actions sf-wide">
        <button type="submit" disabled={state.busy}><Icon name="send" size={16} /> {state.busy ? "Sending…" : "Send question"}</button>
        <small>We only use this to reply to you. See the <Link to="/privacy">Privacy Policy</Link>.</small>
      </div>
    </form>
  );
}
