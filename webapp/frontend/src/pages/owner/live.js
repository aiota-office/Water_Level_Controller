// Shared helpers for the owner's live pages: polling the controller's live state, a ticking clock,
// and schedule maths (times are the controller's local time, the same as this browser's).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api.js";

// Poll /live every 1.5 s while the page is visible. Returns { data, error, reload, fetchedAt }.
export function useLive(deviceId, everyMs = 1500) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [fetchedAt, setFetchedAt] = useState(0);
  const alive = useRef(true);
  const reload = useCallback(async () => {
    if (!deviceId) return;
    try {
      const d = await api(`/api/devices/${deviceId}/live`);
      if (!alive.current) return;
      setData(d); setError(""); setFetchedAt(Date.now());
    } catch (e) { if (alive.current) setError(e.message); }
  }, [deviceId]);
  useEffect(() => {
    alive.current = true;
    setData(null);
    reload();
    const t = setInterval(() => { if (!document.hidden) reload(); }, everyMs);
    const vis = () => { if (!document.hidden) reload(); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive.current = false; clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [reload, everyMs]);
  return { data, error, reload, fetchedAt };
}

// Re-render every `ms` (for countdowns)
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function clock(secs) {
  if (secs == null || secs < 0) return "—";
  const s = Math.floor(secs % 60), m = Math.floor(secs / 60) % 60, h = Math.floor(secs / 3600);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function agoText(secs) {
  if (secs == null) return "never";
  if (secs < 5) return "just now";
  if (secs < 90) return `${Math.round(secs)} s ago`;
  if (secs < 5400) return `${Math.round(secs / 60)} min ago`;
  if (secs < 172800) return `${Math.round(secs / 3600)} h ago`;
  return `${Math.round(secs / 86400)} days ago`;
}

export const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const fromMin = (m) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
export const durationMin = (on, off) => ((toMin(off) - toMin(on)) + 1440) % 1440;

export function durationText(min) {
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

// Is a schedule window running now? (handles windows that cross midnight)
export function inWindow(s, nowMin) {
  const on = toMin(s.on_time), off = toMin(s.off_time);
  return on < off ? nowMin >= on && nowMin < off : nowMin >= on || nowMin < off;
}

// The schedule running now, or the next one to start, with minutes until it starts / ends
export function nextSchedule(schedules, date = new Date()) {
  if (!schedules?.length) return null;
  const nowMin = date.getHours() * 60 + date.getMinutes();
  const running = schedules.find((s) => inWindow(s, nowMin));
  if (running) return { s: running, running: true, inMin: (toMin(running.off_time) - nowMin + 1440) % 1440 };
  let best = null;
  for (const s of schedules) {
    const inMin = (toMin(s.on_time) - nowMin + 1440) % 1440 || 1440;
    if (!best || inMin < best.inMin) best = { s, running: false, inMin };
  }
  return best;
}

// Two windows overlap?
export function overlaps(a, b) {
  const seg = (s) => {
    const on = toMin(s.on_time), off = toMin(s.off_time);
    return on < off ? [[on, off]] : [[on, 1440], [0, off]];
  };
  return seg(a).some(([a1, a2]) => seg(b).some(([b1, b2]) => a1 < b2 && b1 < a2));
}
