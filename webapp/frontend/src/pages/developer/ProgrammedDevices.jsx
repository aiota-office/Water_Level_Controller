import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { PageHead, Tiles, fmtTime, useLoad } from "../../components/common.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import RolloutPanel from "../../components/RolloutPanel.jsx";
import { Pager, usePaged } from "../../components/Pager.jsx";

// Why a controller can't be updated over Wi-Fi right now ("" = it can)
function otaBlock(d) {
  if (d.kind !== "motor") return "Sensor nodes have no Wi-Fi: use Re-flash (USB).";
  if (!d.linked) return "Not linked to this web app yet (no server key).";
  if (!d.ota_ready) return `Runs firmware ${d.fw_version || "?"}: updates over Wi-Fi need 0.3.2 or newer. Re-flash it by USB once.`;
  if (!d.online) return "Offline: it has to be reporting over Wi-Fi.";
  if (d.motor_on) return "The motor is running: the controller restarts to install an update.";
  if (MOVING.includes(d.ota?.step)) return "An update is on its way.";
  return "";
}

// An update over Wi-Fi, step by step (firmware 0.3.6+ reports "downloading" and "confirmed" itself)
const STEPS = [
  ["building", "Building"], ["sent", "Sent"], ["received", "Received"],
  ["downloading", "Downloading"], ["installed", "Installed"], ["confirmed", "Confirmed"],
];
const MOVING = ["building", "sent", "received", "downloading", "installed"];
const STEP_HELP = {
  building: "Making this controller's firmware (about a minute; several controllers are built one after another).",
  sent: "Waiting for the controller to take the update command.",
  received: "The controller has the command and is starting the download.",
  downloading: "Downloading and checking the new firmware; then it restarts (the motor stays off meanwhile).",
  installed: "Running the new version on trial: it must reach this web app within 10 minutes, or it goes back to the old one.",
  confirmed: "The new version reached the web app, so it stays.",
};

function OtaSteps({ ota }) {
  if (!ota?.step) return null;
  const test = /^Rollback test/.test(ota.message || "");
  const passed = test && ota.step === "rolled_back";
  const bad = (ota.step === "failed" || ota.step === "rolled_back") && !passed;
  const at = passed ? 5 : ota.step === "rolled_back" ? 4 : bad ? -1 : STEPS.findIndex(([k]) => k === ota.step);
  const firewall = ota.step === "failed" && /connect|refused|timed out|timeout/i.test(ota.message || "");
  const title = passed ? "Rollback test passed"
    : test && ota.step === "confirmed" ? "Rollback test failed"
    : test ? `Rollback test: v${ota.version}`
    : ota.step === "confirmed" ? `Updated to v${ota.version}`
    : ota.step === "rolled_back" ? `v${ota.version} rolled back`
    : ota.step === "failed" ? `Update to v${ota.version} failed` : `Updating to v${ota.version}`;
  return (
    <div className={`ota-track ${bad || (test && ota.step === "confirmed") ? "bad" : ota.step === "confirmed" || passed ? "ok" : ""}`} title={ota.message}>
      <div className="ota-track-title"><strong>{title}</strong><small>{fmtTime(ota.at)}</small></div>
      {at >= 0 && (
        <ol className="ota-steps">
          {STEPS.map(([k, label], i) => (
            <li key={k} className={i < at || (i === at && (k === "confirmed" || passed)) ? "done" : i === at ? (bad ? "stopped" : "now") : ""}>
              {passed && k === "confirmed" ? "Went back" : label}
            </li>
          ))}
        </ol>
      )}
      <div className="small muted">
        {bad || test ? ota.message : STEP_HELP[ota.step]}
        {firewall && " The controller couldn't download from this PC: allow the web app's port through Windows Firewall."}
      </div>
    </div>
  );
}

function OtaButton({ d, onDone }) {
  const [busy, setBusy] = useState(false);
  const block = otaBlock(d);
  const testBlock = block || (fwNum(d.fw_version) < fwNum("0.3.6") ? "A rollback test needs firmware 0.3.6 or newer on the controller." : "");
  return (
    <>
    <ConfirmButton disabled={!!block || busy} title={block || "Install the active firmware version on this controller over Wi-Fi"}
      question={`Update ${d.device_id} over Wi-Fi?`}
      detail="It downloads the active firmware version and restarts (about a minute; the motor stays off meanwhile). If the new version can't reach this web app within 10 minutes, it goes back to the old one by itself."
      yes="Yes, update"
      onConfirm={async () => {
        setBusy(true);
        try { const r = await api(`/api/firmware/ota/${d.device_id}`, { method: "POST" }); onDone({ ok: true, text: `${d.device_id}: v${r.version} is on its way. Its version here changes when it has restarted.` }); }
        catch (e) { onDone({ ok: false, text: `${d.device_id}: ${e.message}` }); }
        setBusy(false);
      }}>{busy ? "Building…" : "Update over Wi-Fi"}</ConfirmButton>
    <ConfirmButton className="small-btn" disabled={!!testBlock || busy} title={testBlock || "Check the safety return: update it, then don't let the new version confirm itself"}
      question={`Test the rollback on ${d.device_id}?`}
      detail="It installs the active version over Wi-Fi, then this web app stops answering it for about 12 minutes. The new version can't confirm itself, so after 10 minutes the controller should go back to its previous version by itself. Meanwhile it keeps controlling the motor, but commands from the app don't reach it."
      yes="Yes, run the test"
      onConfirm={async () => {
        setBusy(true);
        try { await api(`/api/firmware/ota/${d.device_id}?test_rollback=true`, { method: "POST" }); onDone({ ok: true, text: `${d.device_id}: rollback test started. Follow it in the list (about 12 minutes).` }); }
        catch (e) { onDone({ ok: false, text: `${d.device_id}: ${e.message}` }); }
        setBusy(false);
      }}>Test rollback</ConfirmButton>
    </>
  );
}

const fwNum = (v) => String(v || "0").split(".").reduce((n, x) => n * 1000 + (parseInt(x, 10) || 0), 0);

export default function ProgrammedDevices() {
  const [fast, setFast] = useState(false);
  const [devices, reloadDevices] = useLoad("/api/firmware/devices", fast ? 3000 : 10000);
  const [builds, reloadBuilds] = useLoad("/api/firmware/builds", 30000);
  const buildPages = usePaged(builds);                     // latest 10 first, then 2, 3, 4 ...
  const [where] = useLoad("/api/firmware/ota-address");
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");   // ?q= from a scanned QR sticker
  const [msg, setMsg] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const moving = !!devices?.some((d) => MOVING.includes(d.ota?.step));
  if (moving !== fast) setFast(moving);   // follow an update closely while one is moving
  const nav = useNavigate();
  const s = q.trim().toLowerCase();
  const shown = devices?.filter((d) => !s || `${d.device_id} ${d.owner || ""} ${d.owner_email || ""}`.toLowerCase().includes(s));
  const devPages = usePaged(shown);                        // 10 boards a page
  useEffect(() => { devPages.setPage(1); }, [s]);          // eslint-disable-line react-hooks/exhaustive-deps
  const unassigned = devices?.filter((d) => !d.owner_id).length;
  const ready = shown?.filter((d) => d.kind === "motor" && !otaBlock(d)) || [];
  const chosen = (devices || []).filter((d) => picked.has(d.device_id));
  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  async function updateChosen() {
    const r = await api("/api/firmware/ota-bulk", { method: "POST", body: { device_ids: chosen.map((d) => d.device_id) } });
    const skipped = r.results.filter((x) => !x.ok);
    setMsg({
      ok: r.queued > 0,
      text: `${r.queued} controller${r.queued === 1 ? "" : "s"} queued: each is built, then sent, one after another. Follow the steps in the list.`
        + (skipped.length ? ` Skipped: ${skipped.map((x) => `${x.device_id} (${x.message})`).join("; ")}` : ""),
    });
    setPicked(new Set());
    reloadDevices(); reloadBuilds();
  }
  return (
    <div className="stack">
      <PageHead title="Devices" sub="Every board in the system: flashed from here, or registered by a technician from its label. “Programmed — not assigned” boards are waiting for a technician.">
        <Link className="btn ghost" to={`/developer/stickers${shown?.length ? `?ids=${shown.map((d) => d.device_id).join(",")}` : ""}`}>QR stickers</Link>
        <Link className="btn" to="/developer/firmware">+ New firmware</Link>
      </PageHead>
      <Tiles items={[
        { label: "Devices", value: devices ? devices.length : "—" },
        { label: "Not assigned yet", value: devices ? unassigned : "—" },
        { label: "Builds", value: builds ? builds.length : "—" },
        { label: "Upload failures", value: builds ? builds.filter((b) => b.status === "upload_failed").length : "—" },
      ]} />
      <RolloutPanel />
      <section className="card">
        <div className="card-head">
          <h2>Device list</h2>
          <input type="search" placeholder="Search device ID or user" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 240 }} />
        </div>
        {msg && <div className={`msg ${msg.ok ? "ok" : "error"}`}>{msg.text}</div>}
        {devices?.some((d) => d.kind === "motor") && (
          <div className="ota-bar">
            <span className="small">
              {chosen.length ? <strong>{chosen.length} chosen</strong> : "Tick controllers to update several at once."}
              {where && <span className="muted"> · Controllers download updates from <span className="mono">{where.base_url}</span>
                {where.public ? " (online, works from anywhere)" : " (this PC, same Wi-Fi only; set PUBLIC_URL once the app is hosted)"}</span>}
            </span>
            <span className="row">
              {ready.length > 0 && <button className="small-btn" onClick={() => setPicked(new Set(ready.map((d) => d.device_id)))}>Choose all ready ({ready.length})</button>}
              {chosen.length > 0 && <button className="small-btn" onClick={() => setPicked(new Set())}>Clear</button>}
              <ConfirmButton className="small-btn" disabled={!chosen.length} yes="Yes, update them"
                question={`Update ${chosen.length} controller${chosen.length === 1 ? "" : "s"} over Wi-Fi?`}
                detail="Each gets the active firmware version, one after another. A controller whose motor is running, or that is offline, is skipped. If a new version can't reach this web app within 10 minutes, that controller goes back to its old version by itself."
                onConfirm={updateChosen}>Update chosen</ConfirmButton>
            </span>
          </div>
        )}
        {!shown ? <div className="muted">Loading…</div> : !shown.length ? <div className="muted">{s ? "No match." : "No devices yet. Make one with New firmware."}</div> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th /><th>Device ID</th><th>Type</th><th>Firmware</th><th>Programmed</th><th>User</th><th /></tr></thead>
              <tbody>
                {devPages.pageRows.map((d) => (
                  <tr key={d.device_id}>
                    <td>{d.kind === "motor" && (
                      <input type="checkbox" aria-label={`Choose ${d.device_id}`} checked={picked.has(d.device_id)} disabled={!!otaBlock(d) && !picked.has(d.device_id)}
                        title={otaBlock(d) || "Choose for an update over Wi-Fi"} onChange={() => toggle(d.device_id)} />
                    )}</td>
                    <td className="mono">{d.device_id}</td>
                    <td>{d.kind === "motor" ? "Motor controller" : "Sensor node"}</td>
                    <td>{d.fw_version || "—"}<OtaSteps ota={d.ota} /></td>
                    <td>{d.programmed_here ? fmtTime(d.programmed_at) : <span className="muted small">Not here: registered by {d.technician || "a technician"}</span>}</td>
                    <td>{d.owner_id
                      ? <span className="pill pill-resolved" title={d.owner_email || ""}>{d.owner || "Assigned"}</span>
                      : <span className="pill pill-open">Programmed — not assigned</span>}</td>
                    <td className="row">
                      <button className="small-btn" onClick={() => nav(`/developer/firmware?reflash=${d.device_id}`)}
                        title={d.owner_id ? `New firmware for this board; it stays with ${d.owner}` : "New firmware for this board"}>Re-flash</button>
                      {d.kind === "motor" && <OtaButton d={d} onDone={(m) => { setMsg(m); reloadDevices(); reloadBuilds(); }} />}
                      <ConfirmButton disabled={!!d.owner_id}
                        title={d.owner_id ? `Belongs to ${d.owner}. To free it, a technician deletes it from ${d.owner} (Technician login → My users → ${d.owner}).` : "Delete this device"}
                        question={`Delete ${d.device_id}?`} detail="Its firmware build history stays."
                        onConfirm={async () => { await api(`/api/devices/${d.device_id}`, { method: "DELETE" }); reloadDevices(); }}>Delete</ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager p={devPages} noun="boards" />
        {devices?.some((d) => d.owner_id) && (
          <p className="muted small">A board that belongs to a user can't be deleted here, so the user's readings aren't lost by accident. Re-flash works for any board. To free one for a new installation, a technician deletes it from that user (Technician login → My users → the user → Delete), or deletes the user; the board then shows here as “Programmed — not assigned”.</p>
        )}
      </section>
      <section className="card">
        <h2>Recent builds</h2>
        {!builds?.length ? <div className="muted small">No builds yet.</div> : (
          <>
          <div className="table-scroll">
            <table>
              <thead><tr><th>#</th><th>Device ID</th><th>Version</th><th>Status</th><th>When</th></tr></thead>
              <tbody>
                {buildPages.pageRows.map((b) => (
                  <tr key={b.id}>
                    <td>{b.id}</td><td className="mono">{b.device_id}</td><td>{b.fw_version}</td>
                    <td><span className={`pill pill-build-${b.status}`}>{b.status === "ota_sent" ? "sent over Wi-Fi" : b.status.replace("_", " ")}</span></td>
                    <td>{fmtTime(b.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager p={buildPages} noun="builds" />
          </>
        )}
      </section>
    </div>
  );
}
