// A button that asks "are you sure?" inside the page (no browser pop-up: the Claude app's browser and
// some others block window.confirm, which made deletes silently do nothing). Errors show in place too.
import { useState } from "react";

export default function ConfirmButton({
  children, question, detail, yes = "Yes, delete", onConfirm, className = "small-btn danger-text", disabled, title,
}) {
  const [state, setState] = useState("idle"); // idle | asking | busy
  const [error, setError] = useState("");
  const [why, setWhy] = useState(false);       // a locked button: tapping it shows why (phones have no hover tooltip)

  async function go() {
    setState("busy");
    setError("");
    try {
      await onConfirm();
      setState("idle");
    } catch (e) {
      setError(e.message || "That didn't work");
      setState("asking");
    }
  }

  if (state === "idle" && disabled && title) {
    // Locked, with a reason: it looks disabled but can be tapped to read the reason, instead of seeming broken
    return (
      <span className="locked-btn">
        <button type="button" className={`${className} is-locked`} aria-disabled="true" aria-expanded={why} title={title}
          onClick={() => setWhy(!why)}>
          {children}
        </button>
        {why && <span className="locked-why" role="note">🔒 {title}</span>}
      </span>
    );
  }
  if (state === "idle") {
    return (
      <button type="button" className={className} disabled={disabled} title={title} onClick={() => { setError(""); setState("asking"); }}>
        {children}
      </button>
    );
  }
  return (
    <span className="confirm-inline" role="alertdialog" aria-label={question}>
      <span className="confirm-q"><strong>{question}</strong>{detail && <small>{detail}</small>}</span>
      <span className="row">
        <button type="button" className="danger" onClick={go} disabled={state === "busy"}>{state === "busy" ? "Working…" : yes}</button>
        <button type="button" className="ghost" onClick={() => { setState("idle"); setError(""); }} disabled={state === "busy"}>Cancel</button>
      </span>
      {error && <span className="confirm-err">{error}</span>}
    </span>
  );
}
