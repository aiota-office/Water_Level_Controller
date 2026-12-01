// The three numbers on the home page.
// While `sample` is true the page shows a small "Sample figures" tag. To publish real numbers: type them here,
// set `sample` to false, add a line to release-notes.json and rebuild the public app.
export const SITE_STATS = {
  sample: true,
  items: [
    { id: "installations", icon: "home", label: "Installations", value: 250, suffix: "+", note: "homes, apartments and farms running JALOTA", tone: "#2f9be0" },
    { id: "water", icon: "drop", label: "Water saved", value: 2.4, decimals: 1, unit: "million litres", note: "overflow and dry-run waste avoided", tone: "#17a2b8" },
    { id: "energy", icon: "bolt", label: "Energy saved", value: 36500, unit: "kWh", note: "pump hours that did not need to run", tone: "#e08a1e" },
  ],
};

// Once the admin saves the figures (Admin → Settings → Home page figures), the home page shows those instead.
// Until then, or when the server can't be reached, it keeps the numbers above.
import { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";

export function useSiteStats() {
  const [live, setLive] = useState(null);
  useEffect(() => {
    let on = true;
    api("/api/public/figures").then((f) => { if (on && f?.configured) setLive(f); }).catch(() => {});
    return () => { on = false; };
  }, []);
  return useMemo(() => {
    if (!live) return SITE_STATS;
    const value = { installations: live.installations, water: live.water_million_litres, energy: live.energy_kwh };
    return { sample: live.sample, items: SITE_STATS.items.map((s) => ({ ...s, value: value[s.id] ?? s.value })) };
  }, [live]);
}
