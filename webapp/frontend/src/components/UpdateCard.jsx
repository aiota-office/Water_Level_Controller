// Profile page: which version of the app this is, whether a newer one is ready, and a button to load it.
import { useAuth } from "../auth.jsx";
import { notesFor, releaseOf, releasesSince } from "../lib/releases.js";
import { useAppUpdate } from "../update.js";
import { fmtTime } from "./common.jsx";
import Icon from "./Icon.jsx";

export default function UpdateCard() {
  const { user } = useAuth();
  const { current, latest, available, checking, failed, checkedAt, check, apply } = useAppUpdate();

  // What changed: the releases after this one when an update is ready, otherwise the notes of this version.
  const releases = latest?.releases || [];
  const newer = available ? releasesSince(releases, current.version) : [];
  const shown = available ? newer : [releaseOf(releases, current.version)].filter(Boolean);
  const sameVersion = available && newer.length === 0;     // a rebuild of the same version number: small fixes

  return (
    <section className={`card update-card${available ? " has-update" : ""}`}>
      <div className="card-head">
        <h2><Icon name="refresh" size={18} /> App update</h2>
        {available && <span className="pill update-pill">Update available</span>}
      </div>

      <p className="update-version">
        <strong>Version {current.version}</strong>
        {current.builtAt && <span className="muted small"> · installed {fmtTime(current.builtAt)}</span>}
      </p>

      {available ? (
        <>
          <p>{sameVersion
            ? <>A newer build of version {latest.version} is ready, with small fixes and improvements.</>
            : <>Version <strong>{latest.version}</strong> is ready.</>}</p>
          <div className="row wrap">
            <button type="button" onClick={apply}><Icon name="install" size={16} /> Update now</button>
            <span className="muted small">The app reloads, so finish what you are doing first.</span>
          </div>
        </>
      ) : (
        <p className="ok-text">{failed && !latest
          ? "Could not check for a new version just now. Check your connection and try again."
          : <>✓ You have the latest version.</>}</p>
      )}

      {shown.length > 0 && (
        <details className="update-notes" open={available}>
          <summary>{available ? "What's new" : `What's new in ${current.version}`}</summary>
          {shown.map((r) => {
            const notes = notesFor(r, user.role);
            return notes.length > 0 && (
              <div key={r.version}>
                {available && <strong className="small">{r.version} · {r.title}</strong>}
                <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>
              </div>
            );
          })}
        </details>
      )}

      <div className="row wrap update-foot">
        <button type="button" className="ghost" onClick={check} disabled={checking}>
          <Icon name="refresh" size={16} /> {checking ? "Checking…" : "Check for updates"}
        </button>
        {checkedAt && !checking && (
          <span className="muted small">{failed ? "Could not reach the server" : `Checked ${new Date(checkedAt).toLocaleTimeString([], { timeStyle: "short" })}`}</span>
        )}
      </div>
    </section>
  );
}
