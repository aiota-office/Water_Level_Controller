// Full code editor (scrollable, editable, line numbers) and a form for the #define pin / setting lines.
import { useMemo, useRef } from "react";

// ---------- #define parsing ----------
const DEFINE_RE = /^(\s*#define\s+)([A-Z][A-Z0-9_]*)(\s+)([-\w.]+)([ \t]*(?:\/\/.*)?)$/;
const PIN_NAME = /(_PIN|SCK|MISO|MOSI|NSS|_RST|DIO\d|TRIG|ECHO)$/;
const OUTPUT_HINT = /(RELAY|LED|TRIG|NSS|SCK|MOSI|_RST)/;
const SKIP = new Set(["DEVICE_ID", "FW_VERSION"]);
// ESP32 (classic) GPIOs a board can use; 6-11 run the flash chip, 34-39 are input-only
const VALID_GPIO = new Set([0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 37, 38, 39]);

export function parseDefines(code) {
  const out = [];
  code.split("\n").forEach((line, i) => {
    const m = line.match(DEFINE_RE);
    if (!m || SKIP.has(m[2])) return;
    const comment = (m[5] || "").replace(/^\s*\/\/\s?/, "").trim();
    out.push({ line: i, name: m[2], value: m[4], comment, pin: PIN_NAME.test(m[2]) && /^\d+$/.test(m[4]) });
  });
  return out;
}

export function setDefine(code, lineNo, value) {
  const lines = code.split("\n");
  const m = lines[lineNo]?.match(DEFINE_RE);
  if (!m) return code;
  lines[lineNo] = `${m[1]}${m[2]}${m[3]}${value}${m[5] || ""}`;
  return lines.join("\n");
}

export function pinWarnings(defs) {
  const pins = defs.filter((d) => d.pin);
  const warn = {};
  const seen = {};
  for (const p of pins) {
    const n = Number(p.value);
    if (!VALID_GPIO.has(n)) warn[p.name] = n >= 6 && n <= 11 ? "GPIO 6–11 are used by the flash chip" : "Not a usable ESP32 GPIO";
    else if (n >= 34 && OUTPUT_HINT.test(p.name)) warn[p.name] = "GPIO 34–39 are input-only";
    (seen[n] ||= []).push(p.name);
  }
  for (const names of Object.values(seen)) {
    if (names.length > 1) names.forEach((nm) => { warn[nm] ||= `Same pin as ${names.filter((x) => x !== nm).join(", ")}`; });
  }
  return warn;
}

// ---------- pin + settings form ----------
export function DefinesPanel({ code, onChange }) {
  const defs = useMemo(() => parseDefines(code), [code]);
  const warn = useMemo(() => pinWarnings(defs), [defs]);
  const pins = defs.filter((d) => d.pin);
  const settings = defs.filter((d) => !d.pin);
  const field = (d) => (
    <label key={d.name} className={`define ${warn[d.name] ? "bad" : ""}`} title={d.comment}>
      <span className="mono">{d.name}</span>
      <input className="mono" value={d.value} inputMode={d.pin ? "numeric" : "text"}
        onChange={(e) => onChange(setDefine(code, d.line, e.target.value.replace(/[^\w.-]/g, "")))} />
      {(warn[d.name] || d.comment) && <small className={warn[d.name] ? "warn" : "muted"}>{warn[d.name] || d.comment}</small>}
    </label>
  );
  return (
    <div className="defines">
      <h3>Pin configuration</h3>
      <div className="define-grid">{pins.map(field)}</div>
      {settings.length > 0 && (
        <>
          <h3>Other settings</h3>
          <div className="define-grid">{settings.map(field)}</div>
        </>
      )}
    </div>
  );
}

// ---------- the editor ----------
export default function CodeEditor({ value, onChange = () => {}, height = "62vh", readOnly = false }) {
  const gutter = useRef(null);
  const lines = value.split("\n").length;
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join("\n"), [lines]);

  function onKeyDown(e) {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const t = e.currentTarget;
    const { selectionStart: a, selectionEnd: b } = t;
    const next = value.slice(0, a) + "  " + value.slice(b);
    onChange(next);
    requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; });
  }

  return (
    <div className="editor" style={{ height }}>
      <pre ref={gutter} className="editor-gutter" aria-hidden="true">{numbers}</pre>
      <textarea
        className="editor-text" value={value} spellCheck={false} wrap="off" aria-label="Firmware code"
        onChange={(e) => onChange(e.target.value)} onKeyDown={readOnly ? undefined : onKeyDown} readOnly={readOnly}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
      />
    </div>
  );
}
