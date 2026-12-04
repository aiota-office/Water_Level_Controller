// "Ask AI": a side panel where any login asks a question about one of its sites in plain words ("Why didn't the motor
// start yesterday?"). The server answers from that site's own records with Claude. Shown only when the admin has
// switched the AI helper on (ANTHROPIC_API_KEY on the server).
import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useLang, useT } from "../i18n/index.js";
import { useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";
import { bestVoice, sentences, speechText } from "../lib/speech.js";

const SR = typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
const VOICE = { en: "en-IN", hi: "hi-IN", mr: "mr-IN", kn: "kn-IN" };

const OWNER_Q = ["Why did the motor start last time?", "Is anything wrong with my system?", "How much water did I use this week?", "When will the motor start next?"];
const STAFF_Q = ["Any faults or alerts in the last 3 days?", "Why is this controller offline?", "Is the pump getting weaker?", "Summarise this site for a service visit."];

export function useAssistant() {
  const [s] = useLoad("/api/assistant/status");
  return !!s?.enabled;
}

export function AskAiButton({ onClick }) {
  const t = useT();
  return <button type="button" className="ai-btn" onClick={onClick} aria-label={t("Ask AI")}><Icon name="sparkle" size={18} /> <span className="help-text">{t("Ask AI")}</span></button>;
}

export default function AssistantPanel({ role, onClose }) {
  const t = useT();
  const lang = useLang();
  const [devices] = useLoad("/api/devices?kind=motor");
  const [device, setDevice] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState([]);      // { q, a, error, device, busy }
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const input = useRef(null);
  const rec = useRef(null);
  const [listening, setListening] = useState(false);
  const [voiceErr, setVoiceErr] = useState("");
  const [speak, setSpeak] = useState(() => localStorage.getItem("wlc_ai_speak") === "1");
  const canTalk = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(() => () => { rec.current?.abort?.(); window.speechSynthesis?.cancel(); }, []);
  function toggleSpeak() {
    const on = !speak;
    setSpeak(on);
    localStorage.setItem("wlc_ai_speak", on ? "1" : "0");
    if (!on) stopTalking();
  }
  const [voices, setVoices] = useState([]);
  const [voiceName, setVoiceName] = useState(() => localStorage.getItem("wlc_ai_voice") || "");
  const [rate, setRate] = useState(() => Number(localStorage.getItem("wlc_ai_rate")) || 0.9);
  const [showVoice, setShowVoice] = useState(false);
  useEffect(() => {
    if (!canTalk) return undefined;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, [canTalk]);
  const code = VOICE[lang] || "en-IN";
  // voices for the app language first, then the rest
  const voiceList = [...voices].sort((a, b) => (b.lang.startsWith(code.slice(0, 2)) ? 1 : 0) - (a.lang.startsWith(code.slice(0, 2)) ? 1 : 0) || a.name.localeCompare(b.name));
  function pickVoice(name) { setVoiceName(name); localStorage.setItem("wlc_ai_voice", name); }
  function pickRate(r) { setRate(r); localStorage.setItem("wlc_ai_rate", String(r)); }
  const [talking, setTalking] = useState(-1);          // index of the answer being read aloud
  const byVoice = useRef(false);                       // the question was spoken, so read the answer back
  function stopTalking() { window.speechSynthesis?.cancel(); setTalking(-1); }
  function say(text, idx) {
    if (!canTalk) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const all = synth.getVoices();
    const voice = all.find((x) => x.name === voiceName) || bestVoice(all, code);
    const parts = sentences(speechText(text, lang));
    if (!parts.length) return;
    setTalking(idx);
    parts.forEach((p, k) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = voice?.lang || code;
      if (voice) u.voice = voice;
      u.rate = rate;
      u.pitch = 1;
      if (k === parts.length - 1) u.onend = u.onerror = () => setTalking((c) => (c === idx ? -1 : c));
      synth.speak(u);
    });
  }
  // Hold a question in your own voice: the browser turns speech into text, and the question is sent when you stop talking
  function listen() {
    if (listening) { rec.current?.stop(); return; }
    setVoiceErr("");
    stopTalking();
    const r = new SR();
    r.lang = VOICE[lang] || "en-IN";
    r.interimResults = true;
    r.continuous = false;
    let text = "";
    r.onresult = (e) => {
      text = Array.from(e.results).map((x) => x[0].transcript).join(" ");
      setQ(text);
    };
    r.onerror = (e) => setVoiceErr(e.error === "not-allowed" || e.error === "service-not-allowed" ? t("Allow the microphone to use voice.") : e.error === "no-speech" ? t("I didn't hear anything. Try again.") : t("Voice did not work. You can type instead."));
    r.onend = () => { setListening(false); if (text.trim().length >= 3) { byVoice.current = true; ask(text); } };
    rec.current = r;
    setListening(true);
    try { r.start(); } catch { setListening(false); }
  }
  useEffect(() => { if (!device && devices?.length) setDevice(devices[0].device_id); }, [devices, device]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [items]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    input.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function ask(text) {
    const question = (text ?? q).trim();
    if (question.length < 3 || !device || busy) return;
    setQ("");
    setBusy(true);
    const idx = items.length;
    setItems((x) => [...x, { q: question, device, busy: true }]);
    try {
      const r = await api("/api/assistant/ask", { method: "POST", body: { device_id: device, question, lang } });
      setItems((x) => x.map((it, i) => (i === x.length - 1 ? { ...it, busy: false, a: r.answer } : it)));
      if (speak || byVoice.current) say(r.answer, idx);
    } catch (e) {
      setItems((x) => x.map((it, i) => (i === x.length - 1 ? { ...it, busy: false, error: e.message } : it)));
    }
    byVoice.current = false;
    setBusy(false);
  }
  const suggestions = role === "owner" ? OWNER_Q : STAFF_Q;
  const label = (d) => `${d.location || d.device_id}${d.location ? ` (${d.device_id})` : ""}`;
  return (
    <div className="ai-backdrop" onClick={onClose}>
      <aside className="ai-panel" role="dialog" aria-modal="true" aria-label={t("Ask AI")} onClick={(e) => e.stopPropagation()}>
        <header className="ai-head">
          <h2><Icon name="sparkle" size={18} /> {t("Ask AI")}</h2>
          {canTalk && <button type="button" className={`ghost icon-only ai-speak${showVoice ? " on" : ""}`} onClick={() => setShowVoice((x) => !x)} aria-expanded={showVoice} title={t("Voice settings")} aria-label={t("Voice settings")}><Icon name="sliders" size={18} /></button>}
          {canTalk && <button type="button" className={`ghost icon-only ai-speak${speak ? " on" : ""}`} onClick={toggleSpeak} aria-pressed={speak} title={t("Read answers aloud")} aria-label={t("Read answers aloud")}><Icon name="volume" size={18} /></button>}
          <button type="button" className="ghost icon-only" onClick={onClose} aria-label={t("Close")}><Icon name="x" size={18} /></button>
        </header>
        {canTalk && showVoice && (
          <div className="ai-voiceset">
            <label>{t("Voice")}
              <select value={voiceName} onChange={(e) => pickVoice(e.target.value)}>
                <option value="">{t("Automatic (clearest)")}</option>
                {voiceList.map((v) => <option key={v.name + v.lang} value={v.name}>{v.name} ({v.lang})</option>)}
              </select>
            </label>
            <label>{t("Speed")}
              <select value={rate} onChange={(e) => pickRate(Number(e.target.value))}>
                <option value={0.75}>{t("Very slow")}</option>
                <option value={0.9}>{t("Slow (clear)")}</option>
                <option value={1}>{t("Normal")}</option>
                <option value={1.2}>{t("Fast")}</option>
              </select>
            </label>
            <button type="button" className="ghost" onClick={() => say(t("Hello, I am your JALOTA helper."), -2)}><Icon name="volume" size={14} /> {t("Test")}</button>
          </div>
        )}
        {devices && devices.length > 1 && (
          <label className="ai-site">{t("About")}
            <select value={device} onChange={(e) => setDevice(e.target.value)}>
              {devices.map((d) => <option key={d.device_id} value={d.device_id}>{label(d)}</option>)}
            </select>
          </label>
        )}
        <div className="ai-body">
          {!devices ? <div className="muted small">{t("Loading…")}</div> : !devices.length ? (
            <div className="muted small">{t("There is no controller to ask about yet.")}</div>
          ) : !items.length ? (
            <div className="ai-intro">
              <p>{t("Ask about your tanks, motor, alerts or water use. The answer comes from this site's own records.")}</p>
              <div className="ai-sugg">{suggestions.map((s) => <button key={s} type="button" className="ai-chip" onClick={() => ask(t(s))}>{t(s)}</button>)}</div>
            </div>
          ) : (
            <ul className="ai-thread">
              {items.map((it, i) => (
                <li key={i}>
                  <div className="ai-q">{it.q}</div>
                  {it.busy ? <div className="ai-a ai-wait"><span className="ai-dots"><i /><i /><i /></span> {t("Looking at the records…")}</div>
                    : it.error ? <div className="ai-a ai-err">{it.error}</div>
                      : <div className="ai-a">{it.a.split(/\n+/).map((p, k) => <p key={k}>{p.replace(/\*\*/g, "")}</p>)}
                        {canTalk && <button type="button" className={`ai-listen${talking === i ? " on" : ""}`} onClick={() => (talking === i ? stopTalking() : say(it.a, i))}><Icon name="volume" size={14} /> {talking === i ? t("Stop") : t("Listen")}</button>}
                      </div>}
                </li>
              ))}
              <li ref={end} aria-hidden="true" />
            </ul>
          )}
        </div>
        <form className="ai-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <textarea ref={input} rows={2} maxLength={600} value={q} onChange={(e) => setQ(e.target.value)} placeholder={listening ? t("Listening…") : t("Type your question…")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }} aria-label={t("Your question")} disabled={!devices?.length} />
          {SR && <button type="button" className={`ghost ai-mic${listening ? " live" : ""}`} onClick={listen} disabled={busy || !devices?.length} aria-pressed={listening} title={listening ? t("Stop") : t("Ask by voice")} aria-label={listening ? t("Stop") : t("Ask by voice")}><Icon name="mic" size={18} /></button>}
          <button type="submit" disabled={busy || q.trim().length < 3 || !device} aria-label={t("Send")}><Icon name="send" size={18} /></button>
        </form>
        {(listening || voiceErr) && <p className={`ai-voice${voiceErr ? " err" : ""}`} role="status">{voiceErr || t("Listening… speak your question")}</p>}
        <p className="ai-note">{t("Answers are written by AI (Claude) from your site's data and can be wrong. For electrical work, call your technician.")}</p>
      </aside>
    </div>
  );
}
