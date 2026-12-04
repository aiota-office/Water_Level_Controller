// Developer: device type -> device ID -> code (view, edit, pins) -> build -> upload to the PCB -> saved.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiBytes, apiText, saveFile } from "../../api.js";
import { Msg, PageHead, useLoad } from "../../components/common.jsx";
import CodeEditor, { DefinesPanel, parseDefines, pinWarnings } from "../../components/dev/CodeEditor.jsx";
import Icon from "../../components/Icon.jsx";
import UsbBar, { UsbLog } from "../../components/staff/UsbBar.jsx";
import { useUsbLink, verifyBuild } from "../../lib/usbLink.js";

const STEPS = ["Device type", "Device ID", "Code", "Build", "Upload", "Saved"];
const KINDS = {
  sensor: { label: "Sensor node", prefix: "SN-", text: "Ultrasonic sensor on a tank, sends the level over LoRa." },
  motor: { label: "Motor controller node", prefix: "MC-", text: "Runs the motor relays, talks to the sensors and the server." },
};

// Time since `running` became true; measured from the start time, so it stays right even when the
// browser slows timers in a background tab
function useElapsed(running) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const start = Date.now();
    setS(0);
    const t = setInterval(() => setS(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function FirmwareBuilder() {
  const [params] = useSearchParams();
  const reflashId = params.get("reflash");
  const reflashKind = reflashId?.startsWith("MC-") ? "motor" : reflashId?.startsWith("SN-") ? "sensor" : null;
  const [step, setStep] = useState(reflashKind ? 1 : 0);
  const [kind, setKind] = useState(reflashKind);
  const [deviceId, setDeviceId] = useState(reflashId || "");
  const [gen, setGen] = useState(null); // { build, filename }
  const [code, setCode] = useState("");
  const [savedCode, setSavedCode] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState(0);
  const [status] = useLoad("/api/firmware/status");
  const [library] = useLoad(kind ? `/api/firmware/templates?kind=${kind}` : null);
  const [templateId, setTemplateId] = useState(null);
  const [check, setCheck] = useState(null); // result of asking the board which firmware it runs
  const [taken, setTaken] = useState(null); // { id, text } when the ID is registered to a user
  const [manual, setManual] = useState(false); // "I flashed it myself" panel open
  const activeTemplate = library?.find((t) => t.is_active);
  const chosenTemplate = library?.find((t) => t.id === (templateId ?? activeTemplate?.id));
  const usb = useUsbLink();
  const elapsed = useElapsed(busy === "compile");
  // Live stage of the running build, from the server
  const [stage, setStage] = useState(null);
  useEffect(() => {
    if (busy !== "compile" || !gen) { setStage(null); return undefined; }
    const tid = gen.build.template_id;
    const poll = () => api(`/api/firmware/progress?build=${gen.build.id}${tid ? `&template=${tid}` : ""}`)
      .then((r) => setStage(r)).catch(() => {});
    poll();
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [busy, gen]);
  const idOk = kind && new RegExp(`^${KINDS[kind].prefix}[A-Z0-9]{2,12}$`).test(deviceId);
  const dirty = gen && code !== savedCode;
  const pinProblems = Object.keys(pinWarnings(parseDefines(code))).length;

  // Furthest step the user may jump to with the step buttons
  const reachable = !kind ? 0 : !gen ? 1 : gen.build.status === "uploaded" ? 5 : gen.build.has_bin ? 4 : 3;

  async function doing(label, fn) {
    setBusy(label);
    setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(""); }
  }

  function go(i) {
    if (i > reachable || busy) return;
    setMsg(null);
    setStep(i);
  }

  const readId = () => doing("read", async () => {
    const r = await usb.readId(kind);
    const want = KINDS[kind].prefix;
    // The board runs the other firmware: same chip, so the new firmware's ID is the same MAC tail with this prefix
    const id = r.device_id.startsWith(want) ? r.device_id : r.device_id.replace(/^(SN|MC)-/, want);
    setDeviceId(id);
    const from = r.source === "firmware" ? "from the firmware already on the board" : `from the ${r.chip || "ESP32"} chip${r.mac ? ` (MAC ${r.mac})` : ""}`;
    setMsg({ ok: true, text: id === r.device_id ? `Read ${id} ${from}.`
      : `The board now runs the other firmware (${r.device_id}). Flashing it as a ${KINDS[kind].label.toLowerCase()} gives it the ID ${id}.` });
  });
  const nextId = () => doing("next", async () => setDeviceId((await api(`/api/firmware/next-id?kind=${kind}`)).device_id));

  // asReflash: the ID belongs to a user and the developer chose to re-flash it (it stays with that user)
  const generate = (asReflash = false) => doing("gen", async () => {
    const tid = chosenTemplate?.id ?? null;
    // Same ID and same library version as the current build: keep it (and any edits)
    if (gen && gen.build.device_id === deviceId && (gen.build.template_id ?? null) === tid) { setStep(2); return; }
    let r;
    try {
      r = asReflash === true || (reflashId && deviceId === reflashId)
        ? await api(`/api/firmware/reflash/${deviceId}${tid ? `?template_id=${tid}` : ""}`, { method: "POST" })
        : await api("/api/firmware/generate", { method: "POST", body: { kind, device_id: deviceId, template_id: tid } });
    } catch (e) {
      if (e.status === 409) { setTaken({ id: deviceId, text: e.message }); return; }
      throw e;
    }
    setTaken(null);
    setCheck(null);
    setGen({ build: r.build, filename: r.filename });
    setCode(r.code);
    setSavedCode(r.code);
    setStep(2);
  });

  async function saveCode() {
    if (!dirty) return;
    const b = await api(`/api/firmware/builds/${gen.build.id}/code`, { method: "PUT", body: { code } });
    setGen({ ...gen, build: b });
    setSavedCode(code);
  }
  const resetCode = () => doing("reset", async () => {
    const tid = gen.build.template_id;
    const r = await api(`/api/firmware/reflash/${gen.build.device_id}${tid ? `?template_id=${tid}` : ""}`, { method: "POST" });
    setGen({ build: r.build, filename: r.filename });
    setCode(r.code);
    setSavedCode(r.code);
    setMsg({ ok: true, text: `Back to library version ${r.build.template_version || r.build.fw_version}` });
  });

  const toBuild = () => doing("save", async () => { await saveCode(); setStep(3); });

  const compile = () => doing("compile", async () => {
    await saveCode();
    try {
      const b = await api(`/api/firmware/builds/${gen.build.id}/compile`, { method: "POST" });
      setGen({ ...gen, build: b });
      setMsg({ ok: true, text: `Firmware built in ${b.seconds >= 60 ? `${Math.floor(b.seconds / 60)} min ${b.seconds % 60} s` : `${b.seconds} s`}${b.how ? ` (${b.how})` : ""}.` });
      setStep(4);
    } catch (e) {
      const b = (await api("/api/firmware/builds").catch(() => [])).find((x) => x.id === gen.build.id);
      if (b) setGen({ ...gen, build: b });
      throw e;
    }
  });

  const result = async (ok, message) => {
    const b = await api(`/api/firmware/builds/${gen.build.id}/result`, { method: "POST", body: { ok, message } });
    setGen((g) => ({ ...g, build: b }));
  };

  const upload = () => doing("upload", async () => {
    setProgress(0);
    setCheck(null);
    const mode = usb.mode;
    try {
      const r = await usb.flash({
        buildId: gen.build.id, onProgress: setProgress,
        getFiles: () => Promise.all(gen.build.parts.map(async (p) => ({
          address: p.address, bytes: await apiBytes(`/api/firmware/builds/${gen.build.id}/bin?part=${p.part}`),
        }))),
      });
      if (mode === "server") setGen((g) => ({ ...g, build: r.build }));
      else await result(true, `Uploaded over USB (browser) to ${r.chip}`);
      setStep(5);
      // Prove it: ask the freshly started board which firmware it runs
      try { setCheck(await verifyBuild(gen.build)); } catch (e) { setCheck({ ok: false, error: e.message }); }
    } catch (e) {
      if (mode === "browser") await result(false, e.message).catch(() => {});
      else {
        const b = (await api("/api/firmware/builds").catch(() => [])).find((x) => x.id === gen.build.id);
        if (b) setGen((g) => ({ ...g, build: b }));
      }
      throw e;
    }
  });

  // Flashed outside the app (Arduino IDE): optionally check the board over USB before saving it as programmed
  const manualDone = (verify) => doing("manual", async () => {
    await saveCode();
    let note = "Flashed by hand (not checked)";
    if (verify) {
      const r = await verifyBuild(gen.build);
      setCheck(r);
      if (!r.ok) throw new Error("The board doesn't run this firmware yet: " + r.checks.filter((c) => !c.ok).map((c) => `${c.label} is ${c.found || "?"}, expected ${c.expected}`).join("; "));
      note = "Flashed by hand, checked over USB";
    }
    await result(true, note);
    setManual(false);
    setStep(5);
  });
  const verifyNow = () => doing("verify", async () => {
    try { setCheck(await verifyBuild(gen.build)); } catch (e) { setCheck({ ok: false, error: e.message }); }
  });

  const manualPanel = () => (
    <div className="manual-box">
      <h3>Flash it yourself with Arduino IDE</h3>
      <ol className="manual-steps">
        <li><button className="small-btn" onClick={downloadIno}>Download .ino</button> and open it in Arduino IDE. Keep the folder name the same as the file name ({gen.filename.replace(".ino", "")}).</li>
        <li>Tools → Board → <strong>ESP32 Dev Module</strong>, and Tools → Port → the board's COM port.</li>
        <li>Press <strong>Upload</strong>. Then close the Serial Monitor so this page can reach the port.</li>
        <li>Come back here: the app asks the board which firmware it runs (device ID {gen.build.device_id}, version {gen.build.fw_version}) and saves it only if they match.</li>
      </ol>
      <UsbBar />
      <div className="row wrap">
        <button onClick={() => manualDone(true)} disabled={!!busy}>{busy === "manual" ? "Checking the board…" : "Check the board and save"}</button>
        <button className="ghost" onClick={() => manualDone(false)} disabled={!!busy}>Save without checking</button>
        <button className="small-btn" onClick={() => setManual(false)} disabled={!!busy}>Cancel</button>
      </div>
    </div>
  );

  const checkCard = () => !check ? null : (
    <div className={`check-card ${check.ok ? "ok" : "bad"}`}>
      <strong>{check.error ? "Couldn't check the board" : check.ok ? "✓ The board runs this firmware" : "✗ The board runs different firmware"}</strong>
      {check.error ? <span className="muted small">{check.error}</span> : (
        <table><tbody>
          {check.checks.map((c) => (
            <tr key={c.label}><td>{c.label}</td><td className="mono">{c.found || "—"}</td><td>{c.ok ? "✓" : `expected ${c.expected}`}</td></tr>
          ))}
        </tbody></table>
      )}
    </div>
  );

  const downloadIno = async () => saveFile(gen.filename, dirty ? code : await apiText(`/api/firmware/builds/${gen.build.id}/code`), "text/plain");

  const restart = () => { setStep(0); setKind(null); setDeviceId(""); setGen(null); setCode(""); setSavedCode(""); setMsg(null); setProgress(0); };

  const BackBtn = ({ to }) => <button className="ghost" onClick={() => go(to)} disabled={!!busy}><Icon name="back" size={16} /> Back</button>;

  return (
    <div className="stack">
      <PageHead title={reflashId ? `Re-flash ${reflashId}` : "New firmware"} sub="Generate the code for one device ID, adjust it, build it, and upload it to the PCB." />
      <ol className="stepper stepper-grid" style={{ "--n": STEPS.length }}>
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? "active" : i < step ? "done" : ""}>
            <button onClick={() => go(i)} disabled={i > reachable || !!busy} title={i <= reachable ? `Go to ${s}` : ""}><span>{i + 1}</span>{s}</button>
          </li>
        ))}
      </ol>

      <section className="card">
        {step === 0 && (
          <div className="stack">
            <h2>Select the device type</h2>
            <div className="kind-grid">
              {Object.entries(KINDS).map(([k, v]) => (
                <button key={k} className={`kind-card ${kind === k ? "active" : ""}`} onClick={() => {
                  if (k !== kind) { setDeviceId(""); setGen(null); setCode(""); setSavedCode(""); }
                  setKind(k); setStep(1);
                }}>
                  <Icon name={k === "motor" ? "bolt" : "chip"} size={28} />
                  <strong>{v.label}</strong>
                  <span className="muted small">{v.text}</span>
                  <span className="mono small">{v.prefix}xxxxxx</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="stack">
            <h2>Device ID for the {KINDS[kind].label.toLowerCase()}</h2>
            <input className="mono big-input" value={deviceId} onChange={(e) => setDeviceId(e.target.value.toUpperCase().trim())} placeholder={`${KINDS[kind].prefix}E5965C`} disabled={!!reflashId} />
            {!reflashId && (
              <>
                <h3>Read it from the board</h3>
                <UsbBar />
                <div className="row wrap">
                  <button className="ghost" onClick={readId} disabled={!!busy}><Icon name="usb" size={16} /> {busy === "read" ? "Reading chip…" : "Read from the connected ESP32"}</button>
                  <button className="ghost" onClick={nextId} disabled={!!busy}>Use the next free ID</button>
                </div>
                <p className="muted small">Reading gives the same ID the firmware makes from the chip MAC. If it won't connect: close Arduino Serial Monitor, then hold BOOT and tap EN/RESET.</p>
              </>
            )}
            {deviceId && !idOk && <div className="warn">Must look like {KINDS[kind].prefix} followed by 2–12 letters or digits.</div>}
            <h3>Firmware version</h3>
            <div className="row wrap">
              <select value={chosenTemplate?.id ?? ""} onChange={(e) => setTemplateId(Number(e.target.value))} style={{ maxWidth: 360 }} aria-label="Firmware version">
                {!library && <option>Loading…</option>}
                {library?.map((t) => <option key={t.id} value={t.id}>v{t.version}{t.is_active ? " (active)" : ""}{t.notes ? ` · ${t.notes.slice(0, 40)}` : ""}</option>)}
              </select>
              <Link className="small-btn" to="/developer/library">Firmware library</Link>
            </div>
            {taken?.id === deviceId && (
              <div className="keybox">
                <strong>{deviceId} already belongs to a user</strong>
                <span className="small">{taken.text}</span>
                <div className="row wrap">
                  <button onClick={() => generate(true)} disabled={!!busy}>Re-flash {deviceId} (stays with that user)</button>
                  <button className="ghost" onClick={() => { setTaken(null); setDeviceId(""); }} disabled={!!busy}>Use a different ID</button>
                </div>
              </div>
            )}
            <div className="row">
              {!reflashId && <BackBtn to={0} />}
              <button onClick={() => generate()} disabled={!idOk || !!busy}>{busy === "gen" ? "Generating…" : gen && gen.build.device_id === deviceId ? "Next: code" : "Generate code"}</button>
            </div>
          </div>
        )}

        {step === 2 && gen && (
          <div className="stack">
            <div className="card-head">
              <div>
                <h2>Code for {gen.build.device_id}</h2>
                <div className="muted small">{gen.filename} · library version {gen.build.template_version || gen.build.fw_version} · {code.split("\n").length} lines{dirty ? " · unsaved changes" : gen.build.edited ? " · edited" : ""}</div>
              </div>
              <div className="row wrap">
                <button className="small-btn" onClick={downloadIno}>Download .ino</button>
                <button className="small-btn" onClick={resetCode} disabled={!!busy}>Reset to library version</button>
              </div>
            </div>
            <div className="code-layout">
              <DefinesPanel code={code} onChange={setCode} />
              <CodeEditor value={code} onChange={setCode} />
            </div>
            {pinProblems > 0 && <div className="warn">{pinProblems} pin setting{pinProblems > 1 ? "s need" : " needs"} a look (see the red fields).</div>}
            <div className="row">
              <BackBtn to={1} />
              <button onClick={toBuild} disabled={!!busy}>{busy === "save" ? "Saving…" : dirty ? "Save and build" : "Next: build firmware"}</button>
            </div>
          </div>
        )}

        {step === 3 && gen && (
          <div className="stack">
            <h2>Build the firmware (.bin)</h2>
            {status && !status.arduino_cli && (
              <div className="keybox">
                <strong>Arduino CLI wasn't found on the server.</strong>
                <span className="muted small">Install Arduino IDE 2 (it includes Arduino CLI) with the ESP32 core and the LoRa library, or set ARDUINO_CLI in backend/.env, then restart the backend. Meanwhile: download the .ino, flash it from Arduino IDE, and press “I flashed it myself”.</span>
              </div>
            )}
            {status?.arduino_cli && (
              <p className="muted small">
                Arduino CLI {status.arduino_cli_version.replace(/^arduino-cli\s+Version:\s*/i, "").split(" ")[0]} · board {status.fqbn}.{" "}
                {gen.build.edited
                  ? "You edited the code, so this is a full compile: several minutes."
                  : chosenTemplate?.check_status === "ok"
                    ? `Version ${chosenTemplate.version} is already prepared: building just adds this board's ID, a few seconds.`
                    : `First board of version ${chosenTemplate?.version || gen.build.fw_version}: a one-time full compile of several minutes, then every later board takes a few seconds.`}
              </p>
            )}
            {busy === "compile" && (
              <div className="building">
                <div className="spinner" />
                <div className="grow">
                  <strong>Building… {elapsed}</strong>
                  <BuildStage stage={stage} />
                  <div className="muted small">Keep this page open.</div>
                </div>
              </div>
            )}
            <div className="row wrap">
              <BackBtn to={2} />
              <button onClick={compile} disabled={!status?.arduino_cli || !!busy}>{busy === "compile" ? "Building…" : gen.build.has_bin ? "Build again" : "Build firmware"}</button>
              {gen.build.has_bin && <button className="ghost" onClick={() => go(4)} disabled={!!busy}>Next: upload</button>}
              <button className="ghost" onClick={() => setManual(true)} disabled={!!busy}>I flashed it myself</button>
            </div>
            {manual && manualPanel()}
            {gen.build.status === "compile_failed" && gen.build.message && <pre className="usb-log">{gen.build.message}</pre>}
          </div>
        )}

        {step === 4 && gen && (
          <div className="stack">
            <h2>Upload to the PCB</h2>
            <UsbBar />
            <div className="row wrap">
              <BackBtn to={3} />
              <button onClick={upload} disabled={!!busy}><Icon name="usb" size={16} /> {busy === "upload" ? (usb.mode === "browser" ? `Uploading ${progress}%` : "Uploading…") : "Upload"}</button>
              <button className="ghost" onClick={async () => saveFile(`${gen.build.device_id}-${gen.build.fw_version}-full.bin`, await apiBytes(`/api/firmware/builds/${gen.build.id}/bin?part=merged`))}>Download full image</button>
              <button className="ghost" onClick={() => setManual(true)} disabled={!!busy}>I flashed it myself</button>
            </div>
            {manual && manualPanel()}
            {gen.build.parts?.length > 0 && (
              <div className="parts">
                <table>
                  <thead><tr><th>Part</th><th>Address</th><th>Size</th></tr></thead>
                  <tbody>{gen.build.parts.map((p) => (
                    <tr key={p.part}><td>{p.part}</td><td className="mono">0x{p.address.toString(16)}</td><td>{(p.size / 1024).toFixed(0)} KB</td></tr>
                  ))}</tbody>
                </table>
                <p className="muted small">Written the same way Arduino IDE uploads. The settings area (0x9000) is not touched, so the board keeps its saved tank height, offset, network and Wi-Fi. The full image (for blank boards only) erases them.</p>
              </div>
            )}
            {busy === "upload" && usb.mode === "browser" && <div className="progress"><div style={{ width: `${progress}%` }} /></div>}
            {busy === "upload" && usb.mode === "server" && <div className="building"><div className="spinner" /><div className="muted small">Writing flash over {usb.port}… about 20–40 s.</div></div>}
            <p className="muted small">If it won't connect, close Arduino Serial Monitor, hold BOOT and tap EN/RESET.</p>
            {gen.build.status === "upload_failed" && gen.build.message && <pre className="usb-log">{gen.build.message}</pre>}
          </div>
        )}

        {step === 5 && gen && (
          <div className="stack done-box">
            <div className="big-check">✓</div>
            <h2>{gen.build.device_id} is programmed</h2>
            <p className="muted">Saved to the device list as “Programmed — not assigned”, ready for a technician.</p>
            {busy === "verify" ? <div className="building"><div className="spinner" /><span className="muted small">Asking the board which firmware it runs…</span></div> : checkCard()}
            <div className="row wrap">
              <button className="ghost" onClick={verifyNow} disabled={!!busy}><Icon name="check" size={16} /> Check the board again</button>
              <BackBtn to={4} />
              <button onClick={restart}>Program another</button>
              <Link className="btn ghost" to="/developer">Device list</Link>
            </div>
          </div>
        )}
        <Msg msg={msg} />
        <UsbLog />
      </section>
    </div>
  );
}

// Which stage the server's build is in. When this board waits for the version's test build,
// that build's stages are shown too.
function BuildStage({ stage }) {
  if (!stage) return null;
  const own = stage.build;
  const base = stage.template;
  const waiting = own && /test build/.test(own.phase);
  const show = waiting && base ? base : own;
  if (!show) return null;
  const fmt = (n) => (n >= 60 ? `${Math.floor(n / 60)} min ${n % 60} s` : `${n} s`);
  return (
    <div className="stage">
      {waiting && <div className="small">Waiting for the test build of this version, which started when it was uploaded:</div>}
      <div className="stage-now">{show.phase}</div>
      <ol className="stage-list">
        {show.phases.map((p, i) => (
          <li key={i} className={i === show.phases.length - 1 ? "now" : "done"}>{p.text} <span className="muted">{fmt(p.seconds)}</span></li>
        ))}
      </ol>
      {show.mode === "full" && <div className="muted small">Full build: Arduino CLI is slow to start on this PC. Later versions use the quick build.</div>}
      {show.mode === "fast" && <div className="muted small">Quick build: re-running the saved compiler commands.</div>}
    </div>
  );
}
