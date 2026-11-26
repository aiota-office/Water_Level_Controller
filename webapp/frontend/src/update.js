// "Update available", like a phone's system update.
// Every build writes /version.json (see vite.config.js). The running app compares it with the build it was loaded
// from: when they differ, a newer version is on the server. The check runs when the app opens, when it comes back to
// the front (a phone app kept in the background), when the connection returns, and every 10 minutes.
import { useSyncExternalStore } from "react";

export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
export const APP_BUILD = typeof __APP_BUILD__ !== "undefined" ? __APP_BUILD__ : "dev";
export const APP_BUILT_AT = typeof __APP_BUILT_AT__ !== "undefined" ? __APP_BUILT_AT__ : null;

const CHECK_EVERY_MS = 10 * 60 * 1000;
const MIN_GAP_MS = 30 * 1000;      // coming back to the app twice in a row does not ask twice

let state = { checking: false, latest: null, checkedAt: null, failed: false };
const subs = new Set();
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
function set(patch) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}

export async function checkForUpdate() {
  if (state.checking) return;
  set({ checking: true });
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const latest = await res.json();      // a server that has no version.json answers with the app's page: not JSON
    if (!latest || typeof latest.build !== "string") throw new Error("not a version file");
    set({ latest, checking: false, failed: false, checkedAt: Date.now() });
  } catch {
    set({ checking: false, failed: true, checkedAt: Date.now() });   // offline, or an old server: keep what we knew
  }
}

let watching = false;
export function startUpdateWatch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const soon = () => { if (!state.checkedAt || Date.now() - state.checkedAt > MIN_GAP_MS) checkForUpdate(); };
  checkForUpdate();
  setInterval(checkForUpdate, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") soon(); });
  window.addEventListener("online", soon);
}

// Load the new version: ask the browser to look for a new service worker, drop the saved copies of the old app,
// then reload. (Pages are always fetched fresh from the server and built files have new names; clearing the saved
// copies is a safety net so an old saved page can never be shown again.) Never waits more than a few seconds.
export async function applyUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await Promise.race([reg?.update(), new Promise((done) => setTimeout(done, 4000))]);
  } catch { /* no service worker here, or it could not be asked: the reload alone does it */ }
  try {
    if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
  } catch { /* saved copies could not be cleared: carry on */ }
  window.location.reload();
}

export function useAppUpdate() {
  const s = useSyncExternalStore(subscribe, () => state);
  return {
    ...s,
    current: { version: APP_VERSION, build: APP_BUILD, builtAt: APP_BUILT_AT },
    available: !!s.latest && APP_BUILD !== "dev" && s.latest.build !== APP_BUILD,
    check: checkForUpdate,
    apply: applyUpdate,
  };
}
