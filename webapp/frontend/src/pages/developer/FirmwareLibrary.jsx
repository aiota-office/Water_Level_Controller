// Firmware library: every version of the sensor and motor controller source code. Upload an improved .ino
// here (no editing files on the server); the active version is what New firmware builds from.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiText, saveFile } from "../../api.js";
import { Msg, PageHead, fmtTime, useLoad } from "../../components/common.jsx";
import CodeEditor from "../../components/dev/CodeEditor.jsx";
import Icon from "../../components/Icon.jsx";
import ConfirmButton from "../../components/ConfirmButton.jsx";
import { Paged } from "../../components/Pager.jsx";

const KINDS = {
  sensor: { label: "Sensor node", prefix: "SN-", file: "sensor_node.ino" },
  motor: { label: "Motor controller", prefix: "MC-", file: "motor_controller.ino" },
};

// Same checks the server does, so problems show before uploading
export function inspectCode(kind, code) {
  const version = code.match(/#define\s+FW_VERSION\s+"([^"]*)"/)?.[1] || "";
  const other = kind === "sensor" ? "motor" : "sensor";
  const checks = [
    { label: "Version line (#define FW_VERSION)", ok: !!version, detail: version ? `v${version}` : 'add  #define FW_VERSION "0.2.0"' },
    { label: "Device ID line (#define DEVICE_ID)", ok: /#define\s+DEVICE_ID\s+"[^"]*"/.test(code), detail: "the app fills each board's ID in here" },
    { label: "Arduino sketch (setup and loop)", ok: /\bvoid\s+setup\s*\(/.test(code) && /\bvoid\s+loop\s*\(/.test(code), detail: "" },
    {
      label: `${KINDS[kind].label} code`,
      ok: !(code.includes(`"${KINDS[other].prefix}%`) && !code.includes(`"${KINDS[kind].prefix}%`)),
      detail: `makes ${KINDS[kind].prefix} IDs`,
    },
  ];
  return { version, checks, ok: checks.every((c) => c.ok), lines: code.split("\n").length };
}

// Stage of a running test build, asked from the server every few seconds
function useTestStage(t) {
  const [p, setP] = useState(null);
  useEffect(() => {
    if (t.check_status !== "running") { setP(null); return undefined; }
    const poll = () => api(`/api/firmware/progress?template=${t.id}`).then((r) => setP(r.template)).catch(() => {});
    poll();
    const id = setInterval(poll, 4000);
    return () => clearInterval(id);
  }, [t.id, t.check_status]);
  return p;
}

function TestBadge({ t }) {
  const p = useTestStage(t);
  if (t.check_status === "running") {
    const mins = p ? Math.floor(p.elapsed / 60) : 0;
    return <span className="pill pill-in_progress"><span className="dot-spin" /> Test build: {p ? `${p.phase} · ${mins} min` : "running"}</span>;
  }
  if (t.check_status === "ok") return <span className="pill pill-resolved">✓ Builds OK</span>;
  if (t.check_status === "failed") return <span className="pill pill-cmd-failed">✗ Build fails</span>;
  return <span className="pill">Not tested</span>;
}

export default function FirmwareLibrary() {
  const [kind, setKind] = useState("sensor");
  const [list, reload] = useLoad("/api/firmware/templates");
  const [showUpload, setShowUpload] = useState(false);
  const [view, setView] = useState(null); // { mode: "code" | "diff", t, code | diff }
  const [msg, setMsg] = useState(null);
  const viewer = useRef(null);
  const versions = (list || []).filter((t) => t.kind === kind);
  const active = versions.find((t) => t.is_active);
  const running = (list || []).some((t) => t.check_status === "running");

  // Keep test-build results fresh while one is running
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(reload, 4000);
    return () => clearInterval(id);
  }, [running, reload]);

  async function act(fn, ok) {
    setMsg(null);
    try { await fn(); setMsg(ok ? { ok: true, text: ok } : null); } catch (e) { setMsg({ ok: false, text: e.message }); }
    reload();
  }
  async function open(t, mode) {
    setMsg(null);
    try {
      const v = mode === "code"
        ? { mode, t, code: await apiText(`/api/firmware/templates/${t.id}/code`) }
        : { mode, t, diff: await api(`/api/firmware/templates/${t.id}/diff`) };
      setView(v);
      setTimeout(() => viewer.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  const download = async (t) => saveFile(t.filename || KINDS[t.kind].file, await apiText(`/api/firmware/templates/${t.id}/code`), "text/plain");

  return (
    <div className="stack">
      <PageHead title="Firmware library" sub="Every version of the device code. Upload an improved .ino here; New firmware builds from the active version.">
        <button onClick={() => setShowUpload(!showUpload)}><Icon name="plus" size={16} /> {showUpload ? "Close" : "Upload new version"}</button>
      </PageHead>

      <div className="seg">
        {Object.entries(KINDS).map(([k, v]) => (
          <button key={k} className={kind === k ? "active" : ""} onClick={() => { setKind(k); setView(null); }}>
            <Icon name={k === "motor" ? "bolt" : "chip"} size={16} /> {v.label}
            <span className="seg-count">{(list || []).filter((t) => t.kind === k).length}</span>
          </button>
        ))}
      </div>

      {showUpload && <UploadPanel kind={kind} active={active} onDone={(t) => { setShowUpload(false); reload(); setMsg({ ok: true, text: `Version ${t.version} added${t.is_active ? " and made active" : ""}. A test build is running.` }); }} />}
      <Msg msg={msg} />

      {active && (
        <section className="card lib-active">
          <div className="lib-active-head">
            <div className="lib-ver-big">v{active.version}</div>
            <div className="stack-sm grow">
              <div className="row wrap">
                <span className="pill pill-resolved">Active</span>
                {active.source === "built-in" && <span className="pill">Version 1 reference</span>}
                <TestBadge t={active} />
              </div>
              <strong>{active.filename || KINDS[kind].file}</strong>
              <span className="muted small">Added {fmtTime(active.created_at)} by {active.created_by} · {active.lines} lines · {active.defines} settings · {active.builds} board{active.builds === 1 ? "" : "s"} built from it</span>
            </div>
          </div>
          {active.notes && <p className="lib-notes">{active.notes}</p>}
          <div className="row wrap">
            <button className="ghost" onClick={() => open(active, "code")}><Icon name="info" size={16} /> View code</button>
            <button className="ghost" onClick={() => act(() => api(`/api/firmware/templates/${active.id}/check`, { method: "POST" }), "")} disabled={active.check_status === "running"}><Icon name="wrench" size={16} /> Test build</button>
            <button className="ghost" onClick={() => download(active)}><Icon name="save" size={16} /> Download .ino</button>
            <Link className="btn" to="/developer/firmware"><Icon name="bolt" size={16} /> Build a board with it</Link>
          </div>
          {active.check_status === "failed" && <pre className="usb-log">{active.check_message}</pre>}
        </section>
      )}

      <section className="card">
        <h2>Version history</h2>
        {!list ? <div className="muted">Loading…</div> : (
          <Paged rows={versions} noun="versions">{(rows) => (
<ol className="lib-history">
            {rows.map((t) => (
              <li key={t.id} className={t.is_active ? "is-active" : ""}>
                <span className="lib-dot" />
                <div className="lib-row">
                  <div className="lib-row-main">
                    <div className="row wrap">
                      <strong className="lib-ver">v{t.version}</strong>
                      {t.is_active && <span className="pill pill-resolved">Active</span>}
                      {t.source === "built-in" && <span className="pill">Reference</span>}
                      <TestBadge t={t} />
                    </div>
                    <span className="muted small">{fmtTime(t.created_at)} · {t.created_by} · {t.filename || "pasted code"} · {t.lines} lines · {t.builds} build{t.builds === 1 ? "" : "s"}</span>
                    {t.notes && <span className="small">{t.notes}</span>}
                  </div>
                  <div className="row wrap lib-actions">
                    <button className="small-btn" onClick={() => open(t, "code")}>View</button>
                    {!t.is_active && <button className="small-btn" onClick={() => open(t, "diff")}>Compare with active</button>}
                    {!t.is_active && <button className="small-btn" onClick={() => act(() => api(`/api/firmware/templates/${t.id}/activate`, { method: "POST" }), `Version ${t.version} is now active. New builds use it.`)}>Make active</button>}
                    {t.check_status !== "running" && <button className="small-btn" onClick={() => act(() => api(`/api/firmware/templates/${t.id}/check`, { method: "POST" }), "")}>Test build</button>}
                    <button className="small-btn" onClick={() => download(t)}>Download</button>
                    {versions.length > 1 && t.check_status !== "running" && (
                      <ConfirmButton question={`Delete version ${t.version}?`}
                        detail={[
                          t.is_active ? "It is the active version: the newest remaining version becomes active." : "",
                          t.builds ? `${t.builds} board${t.builds === 1 ? " was" : "s were"} built from it; their build records stay, without this code.` : "",
                          t.source === "built-in" ? "It is the version 1 reference code." : "",
                          "This can't be undone.",
                        ].filter(Boolean).join(" ")}
                        onConfirm={async () => { await api(`/api/firmware/templates/${t.id}`, { method: "DELETE" }); setMsg({ ok: true, text: `Version ${t.version} deleted${t.is_active ? "; the newest remaining version is now active" : ""}.` }); reload(); }}>Delete</ConfirmButton>
                    )}
                  </div>
                </div>
                {t.check_status === "failed" && !t.is_active && <details><summary className="small">Why the test build failed</summary><pre className="usb-log">{t.check_message}</pre></details>}
              </li>
            ))}
          </ol>
)}</Paged>
        )}
      </section>

      {view && (
        <section className="card" ref={viewer}>
          <div className="card-head">
            <h2>{view.mode === "code" ? `Code of v${view.t.version}` : `Changes from v${view.diff.from.version} (active) to v${view.diff.to.version}`}</h2>
            <div className="row">
              {view.mode === "diff" && <span className="small"><span className="diff-add-n">+{view.diff.added}</span> <span className="diff-del-n">−{view.diff.removed}</span> lines</span>}
              <button className="small-btn" onClick={() => setView(null)}>Close</button>
            </div>
          </div>
          {view.mode === "code" ? <CodeEditor value={view.code} readOnly height="60vh" /> : <DiffView diff={view.diff} />}
        </section>
      )}
    </div>
  );
}

function DiffView({ diff }) {
  if (!diff.lines.length) return <div className="muted">The code is identical.</div>;
  return (
    <pre className="diff">
      {diff.lines.map((l, i) => {
        const cls = l.startsWith("@@") ? "hunk" : l.startsWith("+++") || l.startsWith("---") ? "file" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : "";
        return <div key={i} className={cls}>{l || " "}</div>;
      })}
      {diff.truncated && <div className="muted">… more changes not shown</div>}
    </pre>
  );
}

function UploadPanel({ kind, active, onDone }) {
  const [code, setCode] = useState("");
  const [filename, setFilename] = useState("");
  const [notes, setNotes] = useState("");
  const [activate, setActivate] = useState(true);
  const [paste, setPaste] = useState(false);
  const [drag, setDrag] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const file = useRef(null);
  const info = useMemo(() => (code ? inspectCode(kind, code) : null), [kind, code]);
  const sameVersion = info?.version && active && info.version === active.version;

  async function pick(f) {
    setMsg(null);
    if (!f) return;
    if (!/\.(ino|cpp|txt)$/i.test(f.name)) return setMsg({ ok: false, text: "Choose the sketch file (.ino)" });
    if (f.size > 500_000) return setMsg({ ok: false, text: "That file is larger than 500 KB" });
    setFilename(f.name);
    setCode((await f.text()).replace(/\r\n/g, "\n"));
  }
  async function upload() {
    setBusy(true);
    setMsg(null);
    try {
      const t = await api("/api/firmware/templates", { method: "POST", body: { kind, code, filename, notes, activate } });
      onDone(t);
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card upload-card">
      <h2>Upload a new {KINDS[kind].label.toLowerCase()} version</h2>
      <div className="upload-steps">
        <div className="upload-step">
          <span className="upload-num">1</span>
          <div className="stack-sm grow">
            <strong>The code</strong>
            {!paste ? (
              <div className={`dropzone ${drag ? "drag" : ""} ${code ? "has" : ""}`} onClick={() => file.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
                role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") file.current?.click(); }}>
                <Icon name="save" size={26} />
                {code ? <span><strong>{filename}</strong> · {info.lines} lines. Click to choose another file.</span>
                  : <span>Drop your <strong>.ino</strong> file here, or click to choose it</span>}
              </div>
            ) : (
              <textarea className="mono paste-box" rows={10} placeholder="Paste the whole sketch here" value={code} onChange={(e) => { setCode(e.target.value); setFilename(KINDS[kind].file); }} />
            )}
            <input ref={file} type="file" accept=".ino,.cpp,.txt" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            <button className="small-btn" style={{ alignSelf: "flex-start" }} onClick={() => setPaste(!paste)}>{paste ? "Choose a file instead" : "Paste code instead"}</button>
          </div>
        </div>

        {info && (
          <div className="upload-step">
            <span className="upload-num">2</span>
            <div className="stack-sm grow">
              <strong>Checks</strong>
              <ul className="check-list">
                {info.checks.map((c) => (
                  <li key={c.label} className={c.ok ? "ok" : "bad"}><span>{c.ok ? "✓" : "✗"}</span>{c.label}{c.detail && <small> · {c.detail}</small>}</li>
                ))}
                {sameVersion && <li className="bad"><span>✗</span>Same version as the active one (v{active.version})<small> · raise FW_VERSION so boards can tell the versions apart</small></li>}
              </ul>
            </div>
          </div>
        )}

        {info && (
          <div className="upload-step">
            <span className="upload-num">3</span>
            <div className="stack-sm grow">
              <strong>What changed</strong>
              <textarea rows={3} placeholder="e.g. Faster LoRa retry, deep sleep between readings" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
              <label className="check"><input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} /><span>Make it the active version (new builds use it; you can switch back any time)</span></label>
              <div className="row wrap">
                <button onClick={upload} disabled={busy || !info.ok || sameVersion}>{busy ? "Uploading…" : `Add v${info.version || "?"} to the library`}</button>
                <span className="muted small">A test build starts straight after, to check it compiles.</span>
              </div>
            </div>
          </div>
        )}
      </div>
      <Msg msg={msg} />
    </section>
  );
}
