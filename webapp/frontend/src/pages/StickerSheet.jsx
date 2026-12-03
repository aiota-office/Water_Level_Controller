// QR stickers for the devices: a sheet to print on A4 label paper (3 across) or plain paper and stick on each box.
// Scanning one opens /d/<device ID>, which leads each login to the right page. ?ids=MC-1,SN-2 picks the devices.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import Brand from "../components/Brand.jsx";
import { PageHead, useLoad } from "../components/common.jsx";
import Icon from "../components/Icon.jsx";
import QrCode from "../components/QrCode.jsx";

const ID = /^(MC|SN)-[A-Z0-9]{2,12}$/;

export default function StickerSheet() {
  const [params, setParams] = useSearchParams();
  const [info] = useLoad("/api/public/info");
  const [text, setText] = useState(params.get("ids") || "");
  const [copies, setCopies] = useState(1);
  const [all, setAll] = useState(null);
  useEffect(() => { setText(params.get("ids") || ""); }, [params]);

  const ids = useMemo(() => [...new Set(text.toUpperCase().split(/[\s,;]+/).filter((x) => ID.test(x)))], [text]);
  const local = /localhost|127\.0\.0\.1|^https?:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(window.location.origin);
  const base = info?.public_url || window.location.origin;

  async function addAll() {
    const list = all || await api("/api/devices?limit=500").catch(() => []);
    setAll(list);
    const merged = [...new Set([...ids, ...list.map((d) => d.device_id)])];
    setParams({ ids: merged.join(",") });
  }

  return (
    <div className="stack sticker-page">
      <div className="no-print stack">
        <PageHead title="QR stickers" sub="Print and stick one on each controller and sensor. Scanning it opens that device in the app for whoever logs in.">
          <button type="button" className="ghost" onClick={addAll}><Icon name="plus" size={16} /> All my devices</button>
          <button type="button" onClick={() => window.print()} disabled={!ids.length}><Icon name="download" size={16} /> Print</button>
        </PageHead>
        <section className="card grid-form">
          <label className="span2">Device IDs (separated by commas or spaces)
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="MC-E5965C, SN-E584F4" />
          </label>
          <label>Copies of each<input type="number" min="1" max="10" value={copies} onChange={(e) => setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
          <div className="muted small span2">
            {ids.length} device{ids.length === 1 ? "" : "s"} · the codes open <code>{base}/d/…</code>
            {!info?.public_url && local && <div className="warn-text">This address only works on this network. Set PUBLIC_URL in the server's .env to the app's internet address before printing stickers for customers.</div>}
          </div>
        </section>
      </div>
      {ids.length > 0 ? (
        <div className="sticker-sheet">
          {ids.flatMap((id) => Array.from({ length: copies }, (_, i) => (
            <div className="sticker" key={`${id}-${i}`}>
              <QrCode text={`${base}/d/${id}`} size={96} title={`Open ${id}`} />
              <div className="sticker-text">
                <Brand size="sm" />
                <strong className="mono">{id}</strong>
                <span>{id.startsWith("MC-") ? "Motor controller" : "Tank sensor"}</span>
                <small>Scan for status and help</small>
              </div>
            </div>
          )))}
        </div>
      ) : <div className="card muted no-print">Type device IDs above, or press "All my devices".</div>}
    </div>
  );
}
