// Installable app (PWA): registers the service worker and keeps the browser's "install" offer so a button can use it.
import { useEffect, useState } from "react";

let deferred = null;                       // the browser's install offer (Chrome / Edge / Android), kept for the button
const listeners = new Set();
const changed = () => listeners.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; changed(); });
  window.addEventListener("appinstalled", () => { deferred = null; changed(); });
}

// Phone app feel: no pinch zoom anywhere (iPhone ignores the viewport's user-scalable=no) and no double-tap zoom.
// The 3D views handle their own two-finger gestures inside their canvas, so those are left alone.
export function lockZoom() {
  const inCanvas = (e) => e.target?.closest?.("canvas");
  ["gesturestart", "gesturechange", "gestureend"].forEach((t) =>
    document.addEventListener(t, (e) => { if (!inCanvas(e)) e.preventDefault(); }, { passive: false }));
  document.addEventListener("touchmove", (e) => {
    if (e.touches.length > 1 && !inCanvas(e)) e.preventDefault();       // two fingers outside a 3D view: no zoom
  }, { passive: false });
  // Double-tap zoom is switched off by the CSS rule touch-action: manipulation (it keeps fast taps on buttons working)
}

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});   // not on http LAN addresses or self-made certificates
  });
}

export const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;

export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    listeners.add(f);
    return () => listeners.delete(f);
  }, []);
  return {
    canPrompt: !!deferred,
    ios: isIos(),
    standalone: isStandalone(),
    secure: window.isSecureContext,
    async install() {
      if (!deferred) return false;
      deferred.prompt();
      const choice = await deferred.userChoice.catch(() => null);
      deferred = null;
      changed();
      return choice?.outcome === "accepted";
    },
  };
}
