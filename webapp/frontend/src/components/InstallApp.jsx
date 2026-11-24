// "Install app": puts the web app on the phone's (or computer's) home screen, where it opens full-screen like an app.
import { useState } from "react";
import { useInstall } from "../pwa.js";
import Icon from "./Icon.jsx";

function IosHint({ onClose }) {
  return (
    <div className="install-hint" role="dialog" aria-label="Install on iPhone">
      <strong>Install on iPhone / iPad</strong>
      <ol>
        <li>Open this page in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button (square with an arrow).</li>
        <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      </ol>
      <button type="button" className="small-btn" onClick={onClose}>OK</button>
    </div>
  );
}

// Small button for the top bar: only shown when installing is possible in this browser
export function InstallButton() {
  const app = useInstall();
  const [hint, setHint] = useState(false);
  if (app.standalone || (!app.canPrompt && !app.ios)) return null;
  return (
    <span className="install-wrap">
      <button type="button" className="install-btn" onClick={() => (app.canPrompt ? app.install() : setHint(!hint))}
        title="Install this app on your phone or computer">
        <Icon name="install" size={16} /> <span>Install app</span>
      </button>
      {hint && <IosHint onClose={() => setHint(false)} />}
    </span>
  );
}

// Card for the Profile page: how to install on each kind of device
export function InstallCard() {
  const app = useInstall();
  if (app.standalone) {
    return (
      <section className="card install-card">
        <h2><Icon name="mobile" size={18} /> App</h2>
        <p className="ok-text">✓ You are using the installed app. It looks for new versions by itself: a red dot on Profile means one is ready.</p>
      </section>
    );
  }
  return (
    <section className="card install-card">
      <h2><Icon name="mobile" size={18} /> Install the app on your phone</h2>
      <p className="muted">It gets its own icon on the home screen and opens full-screen, like any other app. Updates come by themselves, nothing to download from a store.</p>
      {app.canPrompt && <div><button type="button" onClick={app.install}><Icon name="install" size={16} /> Install now</button></div>}
      <ul className="install-steps">
        <li><span className="install-os">Android</span><span>Chrome menu <b>⋮</b> → <b>Install app</b> (or <b>Add to Home screen</b>)</span></li>
        <li><span className="install-os">iPhone</span><span>Safari <b>Share</b> button → <b>Add to Home Screen</b></span></li>
        <li><span className="install-os">Computer</span><span>Chrome / Edge: the install icon at the right end of the address bar</span></li>
      </ul>
      {!app.secure && (
        <p className="warn small">This address is not secure (no https), so phones can only add a shortcut, not install the full app.
          Full install works once the web app runs on a server with https.</p>
      )}
    </section>
  );
}
