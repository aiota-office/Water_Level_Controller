// One shared USB link for the technician / supporter pages.
//  - "server":  the board is plugged into the PC that runs the backend; the backend talks to it (any browser works)
//  - "browser": Web Serial from this browser (Chrome / Edge on a computer)
// Only one browser connection is ever open, and every USB action waits for the one before it,
// so a port is never opened twice ("The port is already open").
import { useSyncExternalStore } from "react";
import { api } from "../api.js";
import { flashFirmware, readDeviceId, SerialConsole, usbSupported } from "./usb.js";

const embedded = () => typeof navigator !== "undefined" && /\b(Claude|Electron)\//.test(navigator.userAgent);
export const browserUsbOk = () => usbSupported() && !embedded();

const KEY_MODE = "wlc_usb_mode", KEY_PORT = "wlc_usb_port";
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

let state = {
  mode: read(KEY_MODE) === "browser" && browserUsbOk() ? "browser" : "server",
  port: read(KEY_PORT) || "",
  connected: false, // browser connection open
  busy: "",         // what the link is doing right now
  log: [],
};
const listeners = new Set();
function set(patch) { state = { ...state, ...patch }; listeners.forEach((l) => l()); }
const addLog = (lines) => set({ log: [...state.log, ...[].concat(lines)].slice(-250) });
export const clearLog = () => set({ log: [] });

let con = null;          // the one browser SerialConsole
let chain = Promise.resolve();
function queue(label, fn) {
  const run = chain.then(async () => {
    set({ busy: label });
    try { return await fn(); } finally { set({ busy: "" }); }
  });
  chain = run.catch(() => {});
  return run;
}

function friendly(e) {
  const m = e?.message || String(e);
  if (/already open/i.test(m)) return new Error("That USB port is already open somewhere else: the Arduino IDE Serial Monitor, another browser tab, or \"USB on this PC\". Close it there (or press Disconnect) and try again.");
  if (/No port selected|NotFoundError/i.test(m)) return new Error("No port chosen. Plug in the board and pick its port (usually “CP210x” or “USB-SERIAL CH340”).");
  if (/Failed to connect|Timed out waiting for packet|No serial data/i.test(m)) return new Error("The ESP32 didn't enter upload mode. Hold BOOT, tap EN/RESET, release BOOT, then try again.");
  if (/Failed to open|NetworkError/i.test(m)) return new Error("Couldn't open the port. Unplug and replug the USB cable, close the Arduino Serial Monitor, and try again.");
  return e instanceof Error ? e : new Error(m);
}

async function browserConsole(fresh) {
  if (fresh && con) await closeBrowser();
  if (con?.port) return con;
  const c = new SerialConsole((line) => addLog(`← ${line}`));
  try { await c.open(); } catch (e) { try { await c.close(); } catch { /* not open */ } throw friendly(e); }
  con = c;
  set({ connected: true });
  addLog("Connected over USB (115200 baud)");
  await new Promise((r) => setTimeout(r, 250));
  await c.writer.write(new TextEncoder().encode("\n")); // end any half-typed line on the board
  return con;
}
async function closeBrowser() {
  const c = con;
  con = null;
  if (c) { await c.close(); addLog("Disconnected"); }
  set({ connected: false });
}

function needPort() {
  if (!state.port) throw new Error("Choose the board's USB port first (press Refresh if it isn't listed).");
}

const hide = (t) => (/^SET (PASS|KEY)\b/i.test(t) ? `${t.split(" ").slice(0, 2).join(" ")} ********` : t);

// Wait for a line that is a whole JSON object
async function browserJson(c) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = c.lines.length;
    await c.writer.write(new TextEncoder().encode("\nJSON\n"));
    const until = Date.now() + 2500;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 100));
      const hit = c.lines.slice(start).find((l) => l.trim().startsWith("{") && l.trim().endsWith("}"));
      if (hit) { try { return JSON.parse(hit.trim()); } catch { /* partial line, keep waiting */ } }
    }
  }
  return null;
}

export const usbLink = {
  setMode(mode) { write(KEY_MODE, mode); if (mode !== "browser") closeBrowser(); set({ mode }); },
  setPort(port) { write(KEY_PORT, port); set({ port }); },
  disconnect: () => queue("disconnect", closeBrowser),

  // Write commands; resolves to { ok, results: [{ cmd, ok, reply }] }. fresh = a different board is plugged in now.
  send(cmds, { fresh = false } = {}) {
    return queue("send", async () => {
      if (state.mode === "server") {
        needPort();
        cmds.forEach((t) => addLog(`→ ${hide(t)}`));
        const r = await api("/api/usb/serial", { method: "POST", body: { port: state.port, commands: cmds } });
        addLog(r.results.map((x) => `${x.ok ? "✓" : "✗"} ${x.cmd}: ${x.reply}`));
        return r;
      }
      const c = await browserConsole(fresh);
      const results = [];
      for (const t of cmds) {
        addLog(`→ ${hide(t)}`);
        const r = await c.command(t, t.toUpperCase() === "CALIBRATE" ? 10000 : 4000);
        results.push({ cmd: hide(t), ok: r.ok, reply: r.text === "no reply" ? "no reply (right board? firmware running?)" : r.text });
      }
      return { ok: results.every((x) => x.ok), results };
    });
  },

  // The board's live JSON status (device ID, motor, levels, Wi-Fi, linked sensors)
  status({ fresh = false } = {}) {
    return queue("status", async () => {
      if (state.mode === "server") {
        needPort();
        const r = await api("/api/usb/status", { method: "POST", body: { port: state.port } });
        return r.status;
      }
      const c = await browserConsole(fresh);
      const j = await browserJson(c);
      if (!j) throw new Error("The board didn't answer. Check the cable and that its firmware is flashed.");
      return j;
    });
  },

  // The wrong board is on the chosen port: look at the other USB ports on this PC for this device ID.
  // Only reads status (the JSON command), never writes. Returns its status, or null if it isn't plugged in.
  findBoard(deviceId) {
    return queue("status", async () => {
      if (state.mode !== "server") return null;
      const ports = await api("/api/usb/ports").catch(() => []);
      for (const p of ports.filter((x) => x.usb && x.port !== state.port)) {
        addLog(`Looking for ${deviceId} on ${p.port}…`);
        const r = await api("/api/usb/status", { method: "POST", body: { port: p.port } }).catch(() => null);
        if (r?.status?.deviceId?.toUpperCase() === deviceId.toUpperCase()) {
          addLog(`Found ${deviceId} on ${p.port}: using it.`);
          write(KEY_PORT, p.port);
          set({ port: p.port });
          return r.status;
        }
      }
      return null;
    });
  },

  // Device ID of the plugged-in board: asks its firmware first, else reads the chip MAC
  readId(kind) {
    return queue("readId", async () => {
      if (state.mode === "server") {
        needPort();
        const r = await api("/api/usb/read-id", { method: "POST", body: { port: state.port, kind } });
        addLog(`Read ${r.device_id} (${r.source === "firmware" ? "from the firmware" : "from the chip"})`);
        return r;
      }
      try {
        const c = await browserConsole(true);
        const j = await browserJson(c);
        if (j?.deviceId) {
          const names = { motor: "motor controller", sensor: "sensor node" };
          const warning = j.device && j.device !== kind ? `This board runs the ${names[j.device] || j.device} firmware, not the ${names[kind]} firmware.` : "";
          addLog(`Read ${j.deviceId} from the firmware`);
          return { device_id: j.deviceId.toUpperCase(), warning, source: "firmware", status: j };
        }
      } catch (e) {
        if (!/didn't answer/.test(e.message)) throw e;
      }
      // No firmware answer: read the chip itself (esptool needs the port to itself)
      await closeBrowser();
      addLog("No firmware reply, reading the chip MAC with esptool…");
      try {
        const r = await readDeviceId(kind, (t) => addLog(t));
        return { device_id: r.deviceId, warning: "", source: "chip", mac: r.mac, chip: r.chip };
      } catch (e) { throw friendly(e); }
    });
  },

  // Write a built firmware to the board. server: the backend runs esptool; browser: esptool-js.
  // getFiles() loads [{ bytes, address }] (browser only). Resolves to { build } (server) or { chip } (browser).
  flash({ buildId, getFiles, onProgress = () => {} }) {
    return queue("flash", async () => {
      if (state.mode === "server") {
        needPort();
        addLog(`Flashing over ${state.port} (esptool on this PC)…`);
        const build = await api(`/api/firmware/builds/${buildId}/flash`, { method: "POST", body: { port: state.port } });
        addLog("Upload done, board restarted");
        return { build };
      }
      await closeBrowser(); // esptool needs the port to itself
      const files = await getFiles();
      try {
        const chip = await flashFirmware(files, { onProgress, log: (t) => addLog(t) });
        addLog(`Upload done to ${chip}`);
        return { chip };
      } catch (e) { throw friendly(e); }
    });
  },
};

// Ask the board which firmware it runs and compare with a build (device ID, version, type).
// Resolves to { ok, checks: [{ label, expected, found, ok }] }.
export async function verifyBuild(build) {
  if (state.mode === "server") {
    if (!state.port) throw new Error("Choose the USB port first");
    addLog(`Checking the board on ${state.port}…`);
    const r = await api(`/api/firmware/builds/${build.id}/verify`, { method: "POST", body: { port: state.port } });
    addLog(r.ok ? "✓ The board runs this firmware" : "✗ The board runs different firmware");
    return r;
  }
  const j = await usbLink.status({ fresh: true });
  const found = { id: String(j.deviceId || "").toUpperCase(), fw: String(j.fw || ""), kind: j.device || "?" };
  const checks = [
    { label: "Device ID", expected: build.device_id, found: found.id, ok: found.id === build.device_id },
    { label: "Firmware version", expected: build.fw_version, found: found.fw, ok: found.fw === build.fw_version },
    { label: "Device type", expected: build.kind, found: found.kind, ok: found.kind === build.kind },
  ];
  return { ok: checks.every((c) => c.ok), checks, status: j };
}

export function useUsbLink() {
  const s = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
  return { ...s, ...usbLink };
}

// ---- turn the controller's status (from USB JSON or from the server) into one shape ----
export function statusFromUsb(j) {
  if (!j) return null;
  const th = j.thresholds || {};
  return {
    via: "usb",
    deviceId: j.deviceId, fw: j.fw, configured: j.configured,
    motor: { on: !!j.motor?.on, mode: j.motor?.autoPaused ? "PAUSED" : "AUTO", reason: j.motor?.reason, fault: j.motor?.fault, runS: j.motor?.runS, type: j.motor?.type, pulseMs: j.motor?.pulseMs },
    thresholds: { low: th.ohLow, high: th.ohHigh, gmin: th.gndMin, maxrun: th.maxRunMin, minoff: th.minOffMin, norise: th.noRiseMin },
    sensors: (j.sensors || []).map((s) => ({
      id: s.id, type: String(s.type).toUpperCase().startsWith("G") ? "G" : "O", level: s.level, rssi: s.rssi,
      flags: s.flags || 0, distance_mm: s.distance_mm || 0, age_s: s.age_s, online: !!s.online,
      snr: s.snr, battery_mv: s.battery_mv >= 0 ? s.battery_mv : undefined, down_rssi: s.down_rssi || undefined,
    })),
    wifi: j.wifi || {}, server: j.server || {}, mqtt: j.mqtt || {}, user: j.user || {},
  };
}

// A steady sensor only sends every 5 min (or on a 1 % change): the controller calls it offline after 11 min
export const SENSOR_OFFLINE_S = 660;

export function statusFromServer(dev) {
  if (!dev) return null;
  const st = dev.status || {};
  // A saved USB read gets older every second: add the time since it was read to each sensor's age
  const since = st.via === "usb" && st.usb_at ? Math.max(0, Math.round((Date.now() - Date.parse(st.usb_at)) / 1000)) : 0;
  const aged = (s) => {
    const age = s.age_s != null && s.age_s >= 0 ? s.age_s + since : s.age_s;
    const online = (s.online ?? (s.level >= 0)) && age != null && age >= 0 && age < SENSOR_OFFLINE_S;
    return { ...s, age_s: age, online };
  };
  return {
    via: st.via === "usb" ? "usb-saved" : "wifi", usbAt: st.usb_at,
    deviceId: dev.device_id, fw: dev.fw_version, online: dev.online, lastSeen: dev.last_seen,
    motor: st.motor || {}, thresholds: st.thresholds || {},
    sensors: (st.sensors || []).map(aged),
    wifi: st.wifi || (st.wifi_rssi ? { connected: true, rssi: st.wifi_rssi } : {}), server: st.server || {}, mqtt: st.mqtt || {},
  };
}
