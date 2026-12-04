// Small pieces shared by the admin pages: paged lists, CSV export, badges, a side panel, "3 h ago".
import { useCallback, useEffect, useState } from "react";
import { pageList } from "../../components/Pager.jsx";
import { apiList, saveFile } from "../../api.js";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";

// A list from the server, one page at a time. `path` already has its filters; ?limit and ?offset are added here.
export function usePaged(path, limit = 50, everyMs = 0) {
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState({ items: null, total: 0, error: "" });
  useEffect(() => setOffset(0), [path]);                     // new filters start again at the first page
  const load = useCallback(() => {
    const sep = path.includes("?") ? "&" : "?";
    return apiList(`${path}${sep}limit=${limit}&offset=${offset}`)
      .then(({ items, total }) => setState({ items, total, error: "" }))
      .catch((e) => setState((s) => ({ ...s, error: e.message })));
  }, [path, limit, offset]);
  useEffect(() => {
    load();
    if (!everyMs) return undefined;
    const t = setInterval(load, everyMs);
    return () => clearInterval(t);
  }, [load, everyMs]);
  return { ...state, offset, limit, setOffset, reload: load };
}

export function Pager({ offset, limit, total, setOffset }) {
  if (!total) return null;
  const last = Math.max(1, Math.ceil(total / limit));
  const page = Math.floor(offset / limit) + 1;
  const end = Math.min(total, offset + limit);
  if (last === 1) return <div className="muted small admin-pager-note">{total} in all</div>;
  return (
    <div className="pager">
      <span className="muted small">{offset + 1}–{end} of {total}</span>
      <nav aria-label="Pages">
        <button type="button" className="pg" disabled={page === 1} onClick={() => setOffset((page - 2) * limit)} aria-label="Previous page">‹</button>
        {pageList(page, last).map((n, i) => n === "…"
          ? <span key={`d${i}`} className="pg-dots">…</span>
          : <button type="button" key={n} className={`pg ${n === page ? "active" : ""}`} onClick={() => setOffset((n - 1) * limit)} aria-current={n === page ? "page" : undefined}>{n}</button>)}
        <button type="button" className="pg" disabled={page === last} onClick={() => setOffset(page * limit)} aria-label="Next page">›</button>
      </nav>
    </div>
  );
}

// Save rows as a CSV file that opens in Excel / Google Sheets. columns: [[header, row => value], ...]
export function downloadCsv(name, rows, columns) {
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([h]) => cell(h)).join(","), ...rows.map((r) => columns.map(([, f]) => cell(f(r))).join(","))];
  saveFile(name, "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
}

export function CsvButton({ name, rows, columns }) {
  return (
    <button type="button" className="ghost" disabled={!rows?.length} onClick={() => downloadCsv(name, rows, columns)}>
      <Icon name="download" size={16} /> Export CSV
    </button>
  );
}

export function RoleBadge({ role }) {
  const r = ROLES[role];
  return <span className="role-badge" style={{ "--rb": r?.color || "var(--muted)" }}>{r?.short || role}</span>;
}

export function StatusDot({ ok, on = "Online", off = "Offline" }) {
  return <span className={`dot ${ok ? "on" : "off"}`}>{ok ? on : off}</span>;
}

export function ago(t) {
  if (!t) return "never";
  const s = (Date.now() - new Date(typeof t === "number" ? t * 1000 : t).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export function hoursText(h) {
  if (h == null) return "—";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}

// A panel that slides in from the right (a sheet from the bottom on phones) with the details of one row
export function Drawer({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button type="button" className="ghost icon-only" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function Kpi({ label, value, sub, tone, icon }) {
  return (
    <div className="kpi" style={tone ? { "--kpi": tone } : undefined}>
      <div className="kpi-top">{icon && <Icon name={icon} size={16} />}<span>{label}</span></div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty muted">{children}</div>;
}
