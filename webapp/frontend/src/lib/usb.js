// USB from the browser (Chrome / Edge only): Web Serial for config commands, esptool-js for flashing.
import { ESPLoader, Transport } from "esptool-js";

export const usbSupported = () => typeof navigator !== "undefined" && "serial" in navigator;

const NOT_SUPPORTED = "USB from the browser needs Chrome or Edge on a computer.";

// ---------- Serial console: send the same commands as the Arduino Serial Monitor ----------
export class SerialConsole {
  constructor(onLine) {
    this.onLine = onLine || (() => {});
    this.lines = [];
    this.waiters = [];
  }

  async open() {
    if (!usbSupported()) throw new Error(NOT_SUPPORTED);
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: 115200 });
    this.writer = this.port.writable.getWriter();
    this.reading = this._readLoop();
  }

  async _readLoop() {
    const decoder = new TextDecoder();
    let buf = "";
    while (this.port?.readable) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) return;
          buf += decoder.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).replace(/\r$/, "");
            buf = buf.slice(i + 1);
            this.lines.push(line);
            this.onLine(line);
            this.waiters = this.waiters.filter((w) => !w(line));
          }
        }
      } catch {
        return;
      } finally {
        this.reader.releaseLock();
      }
    }
  }

  // Send one command and wait for the device's "OK ..." or "ERR ..." reply
  async command(text, timeoutMs = 4000) {
    const reply = new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, text: "no reply" }), timeoutMs);
      this.waiters.push((line) => {
        if (/^(OK|ERR)\b/.test(line.trim())) {
          clearTimeout(timer);
          resolve({ ok: line.trim().startsWith("OK"), text: line.trim() });
          return true;
        }
        return false;
      });
    });
    await this.writer.write(new TextEncoder().encode(text + "\n"));
    return reply;
  }

  // Send a command whose output is several lines (INFO / JSON); collect lines for a while
  async collect(text, ms = 1500) {
    const start = this.lines.length;
    await this.writer.write(new TextEncoder().encode(text + "\n"));
    await new Promise((r) => setTimeout(r, ms));
    return this.lines.slice(start);
  }

  async close() {
    try { await this.reader?.cancel(); } catch { /* already closed */ }
    try { this.writer?.releaseLock(); } catch { /* already released */ }
    try { await this.reading; } catch { /* loop ended */ }
    try { await this.port?.close(); } catch { /* already closed */ }
    this.port = null;
  }
}

// ---------- esptool: read the chip ID and flash firmware ----------
function terminal(log) {
  return { clean() {}, writeLine: (t) => log(t), write: (t) => log(t) };
}

async function connectLoader(log) {
  if (!usbSupported()) throw new Error(NOT_SUPPORTED);
  const port = await navigator.serial.requestPort();
  const transport = new Transport(port, false);
  const loader = new ESPLoader({ transport, baudrate: 460800, romBaudrate: 115200, terminal: terminal(log) });
  const chip = await loader.main();
  return { transport, loader, chip };
}

// Same rule as the firmware's macDeviceId(): prefix + last three bytes of the chip MAC
export async function readDeviceId(kind, log = () => {}) {
  const { transport, loader, chip } = await connectLoader(log);
  try {
    const mac = await loader.chip.readMac(loader);
    const tail = mac.split(":").slice(3).join("").toUpperCase();
    return { deviceId: `${kind === "motor" ? "MC" : "SN"}-${tail}`, mac, chip };
  } finally {
    try { await loader.after("hard_reset"); } catch { /* board may already be reset */ }
    await transport.disconnect();
  }
}

function bytesToBinaryString(bytes) {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return s;
}

// files: [{ bytes, address }] written in one go (bootloader, partitions, boot_app0, app), like Arduino IDE does.
// The settings area (NVS at 0x9000) is not written, so the board keeps its saved settings.
export async function flashFirmware(files, { onProgress = () => {}, log = () => {} } = {}) {
  const { transport, loader, chip } = await connectLoader(log);
  const total = files.reduce((a, f) => a + f.bytes.length, 0);
  const before = files.map((_, i) => files.slice(0, i).reduce((a, f) => a + f.bytes.length, 0));
  try {
    log(`Connected to ${chip}`);
    await loader.writeFlash({
      fileArray: files.map((f) => ({ data: bytesToBinaryString(f.bytes), address: f.address })),
      flashSize: "keep", flashMode: "keep", flashFreq: "keep",
      eraseAll: false, compress: true,
      reportProgress: (i, written, size) => onProgress(Math.round(((before[i] + (written / size) * files[i].bytes.length) / total) * 100)),
    });
    await loader.after("hard_reset");
    return chip;
  } finally {
    await transport.disconnect();
  }
}
