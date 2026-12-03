// "Ask AI": a side panel where any login asks a question about one of its sites in plain words ("Why didn't the motor
// start yesterday?"). The server answers from that site's own records with Claude. Shown only when the admin has
// switched the AI helper on (ANTHROPIC_API_KEY on the server).
import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useLang, useT } from "../i18n/index.js";
import { useLoad } from "./common.jsx";
import Icon from "./Icon.jsx";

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
    setItems((x) => [...x, { q: question, device, busy: true }]);
    try {
      const r = await api("/api/assistant/ask", { method: "POST", body: { device_id: device, question, lang } });
      setItems((x) => x.map((it, i) => (i === x.length - 1 ? { ...it, busy: false, a: r.answer } : it)));
    } catch (e) {
      setItems((x) => x.map((it, i) => (i === x.length - 1 ? { ...it, busy: false, error: e.message } : it)));
    }
    setBusy(false);
  }
  const suggestions = role === "owner" ? OWNER_Q : STAFF_Q;
  const label = (d) => `${d.location || d.device_id}${d.location ? ` (${d.device_id})` : ""}`;
  return (
    <div className="ai-backdrop" onClick={onClose}>
      <aside className="ai-panel" role="dialog" aria-modal="true" aria-label={t("Ask AI")} onClick={(e) => e.stopPropagation()}>
        <header className="ai-head">
          <h2><Icon name="sparkle" size={18} /> {t("Ask AI")}</h2>
          <button type="button" className="ghost icon-only" onClick={onClose} aria-label={t("Close")}><Icon name="x" size={18} /></button>
        </header>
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
                      : <div className="ai-a">{it.a.split(/\n+/).map((p, k) => <p key={k}>{p.replace(/\*\*/g, "")}</p>)}</div>}
                </li>
              ))}
              <li ref={end} aria-hidden="true" />
            </ul>
          )}
        </div>
        <form className="ai-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <textarea ref={input} rows={2} maxLength={600} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Type your question…")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }} aria-label={t("Your question")} disabled={!devices?.length} />
          <button type="submit" disabled={busy || q.trim().length < 3 || !device} aria-label={t("Send")}><Icon name="send" size={18} /></button>
        </form>
        <p className="ai-note">{t("Answers are written by AI (Claude) from your site's data and can be wrong. For electrical work, call your technician.")}</p>
      </aside>
    </div>
  );
}
