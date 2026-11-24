// Send serial-style commands to a motor controller: OTA (queued on the server, picked up over Wi-Fi)
// or USB (straight to the board through the shared USB link, no Wi-Fi needed).
import { useState } from "react";
import { api } from "../../api.js";
import { usbLink } from "../../lib/usbLink.js";
import Icon from "../Icon.jsx";
import UsbBar from "./UsbBar.jsx";

export function useDelivery(controllerId, initial = "ota") {
  const [mode, setMode] = useState(initial);

  // Run commands in order. Returns { ok, usb, results: [{cmd, ok, reply, pending}], failed: [text] }.
  async function send(cmds, opts) {
    if (mode === "usb") {
      const r = await usbLink.send(cmds, opts);
      return { ...r, usb: true, failed: r.results.filter((x) => !x.ok).map((x) => `${x.cmd}: ${x.reply}`) };
    }
    const results = [];
    for (const text of cmds) {
      const c = await api(`/api/devices/${controllerId}/commands`, { method: "POST", body: { text } });
      results.push({ id: c.id, cmd: /^SET (PASS|KEY)/i.test(text) ? `${text.split(" ").slice(0, 2).join(" ")} ********` : text, ok: false, pending: true, reply: "queued: waits for the controller's next Wi-Fi report" });
    }
    return { ok: true, usb: false, results, failed: [] };
  }

  return { mode, setMode, send, controllerId };
}

export function DeliveryPicker({ d, online }) {
  return (
    <div className="delivery-box">
      <div className="delivery">
        <span className="small muted">Send by</span>
        <div className="seg">
          <button className={d.mode === "usb" ? "active" : ""} onClick={() => d.setMode("usb")}><Icon name="usb" size={16} /> USB cable</button>
          <button className={d.mode === "ota" ? "active" : ""} onClick={() => d.setMode("ota")}><Icon name="wifi" size={16} /> Wi-Fi (OTA)</button>
        </div>
        <span className="muted small">
          {d.mode === "ota"
            ? online ? "The controller is online: each change is applied within about 30 s." : "The controller is offline: changes wait on the server and go out when it reports over Wi-Fi."
            : "Instant. Plug the controller into a USB port."}
        </span>
      </div>
      {d.mode === "usb" && <UsbBar compact />}
    </div>
  );
}
