// Shared by the lists that show 10 rows at a time: page numbers (1 2 3 ...) and a from / to date filter.
import { useEffect, useMemo, useState } from "react";

export const PAGE = 10;
export const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// Page numbers: 1 2 3 ... with dots when there are many
export function pageList(cur, last) {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1);
  const set = new Set([1, 2, last - 1, last, cur - 1, cur, cur + 1].filter((n) => n >= 1 && n <= last));
  const out = [];
  [...set].sort((x, y) => x - y).forEach((n, i, arr) => { if (i && n - arr[i - 1] > 1) out.push("…"); out.push(n); });
  return out;
}

// Keeps the page number and the optional date range; hands back the rows of the current page.
// `dateOf(row)` returns the timestamp to filter by (leave it out for a list without a date filter).
export function usePaged(rows, dateOf, size = PAGE) {
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const shown = useMemo(() => (rows || []).filter((r) => {
    if (!dateOf || (!from && !to)) return true;
    const k = dayKey(dateOf(r));
    return (!from || k >= from) && (!to || k <= to);
  }), [rows, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = Math.max(1, Math.ceil(shown.length / size));
  useEffect(() => { setPage(1); }, [from, to]);
  useEffect(() => { if (page > last) setPage(last); }, [page, last]);
  const start = (page - 1) * size;
  return { size, shown, pageRows: shown.slice(start, start + size), page, setPage, last, start, from, setFrom, to, setTo, filtered: Boolean(from || to) };
}

export function DateFilter({ p, label = "" }) {
  return (
    <div className="hist-filter">
      <label>{label ? `${label} from` : "From"}<input type="date" value={p.from} max={p.to || undefined} onChange={(e) => p.setFrom(e.target.value)} /></label>
      <label>{label ? `${label} to` : "To"}<input type="date" value={p.to} min={p.from || undefined} onChange={(e) => p.setTo(e.target.value)} /></label>
      {p.filtered && <button type="button" className="ghost small-btn" onClick={() => { p.setFrom(""); p.setTo(""); }}>Clear dates</button>}
    </div>
  );
}

export function Pager({ p, noun = "" }) {
  if (!p.shown.length) return null;
  return (
    <div className="pager">
      <span className="muted small">{p.start + 1}–{Math.min(p.start + (p.size || PAGE), p.shown.length)} of {p.shown.length}{noun ? ` ${noun}` : ""}</span>
      {(
        <nav aria-label="Pages">
          <button type="button" className="pg" disabled={p.page === 1} onClick={() => p.setPage(p.page - 1)} aria-label="Previous page">‹</button>
          {pageList(p.page, p.last).map((n, i) => n === "…"
            ? <span key={`d${i}`} className="pg-dots">…</span>
            : <button type="button" key={n} className={`pg ${n === p.page ? "active" : ""}`} onClick={() => p.setPage(n)} aria-current={n === p.page ? "page" : undefined}>{n}</button>)}
          <button type="button" className="pg" disabled={p.page === p.last} onClick={() => p.setPage(p.page + 1)} aria-label="Next page">›</button>
        </nav>
      )}
    </div>
  );
}

// A list that shows 10 rows at a time: <Paged rows={rows} noun="devices">{(pageRows) => <table>…</table>}</Paged>
export function Paged({ rows, noun = "", size, children }) {
  const p = usePaged(rows, undefined, size);
  return <>{children(p.pageRows)}<Pager p={p} noun={noun} /></>;
}
