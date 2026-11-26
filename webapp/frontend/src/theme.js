// Light / dark theme. Light is the default; the choice is remembered in this browser.
import { useEffect, useState } from "react";

const KEY = "wlc_theme";
const EVENT = "wlc-theme";

export function getTheme() {
  try { return localStorage.getItem(KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
}

export function setTheme(t) {
  try { localStorage.setItem(KEY, t); } catch { /* storage blocked: still switch for this visit */ }
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0c1720" : "#0a7cb8");
  window.dispatchEvent(new Event(EVENT));
}

export function useTheme() {
  const [t, setT] = useState(getTheme);
  useEffect(() => {
    const on = () => setT(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return t;
}

// Colours the 3D scenes use for sky and floor
export const SCENE = {
  light: { sky: "#dbe9f3", floor: "#c4d5e2" },
  dark: { sky: "#0f1d28", floor: "#1b2b38" },
};
