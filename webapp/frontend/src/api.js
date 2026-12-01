// Small wrapper around fetch for the FastAPI backend.
// VITE_API_URL=/ means "same address as the page" (LAN mode, where /api is passed on to the backend).
const RAW = import.meta.env && import.meta.env.VITE_API_URL;
const BASE = RAW ? RAW.replace(/\/+$/, "") : "http://localhost:8000";
const TOKEN_KEY = "wlc_token";        // short-lived access token, sent with every request
const REFRESH_KEY = "wlc_refresh";    // long-lived refresh token, only used to get a new access token
const VIEW_KEY = "wlc_view_token";    // admin "view as a user": a read-only token kept in THIS tab only (sessionStorage)
const API_V1 = "/api/v1";

// A tab opened by the admin's "View as" shows that user's pages, read-only. Its token lives in the tab's own
// sessionStorage, so the admin's login in the other tabs is never touched.
export function viewToken() {
  try { return sessionStorage.getItem(VIEW_KEY); } catch { return null; }
}
export function isViewMode() {
  return !!viewToken();
}
export function setViewToken(t) {
  try { t ? sessionStorage.setItem(VIEW_KEY, t) : sessionStorage.removeItem(VIEW_KEY); } catch { /* storage blocked */ }
}

export function getToken() {
  const view = viewToken();
  if (view) return view;
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(t) {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
}
export function getRefreshToken() {
  try { return localStorage.getItem(REFRESH_KEY); } catch { return null; }
}
export function setRefreshToken(t) {
  try { t ? localStorage.setItem(REFRESH_KEY, t) : localStorage.removeItem(REFRESH_KEY); } catch { /* storage blocked */ }
}
export function clearSession() {
  setToken(null);
  setRefreshToken(null);
}

// The pages write "/api/..."; the server's current version is /api/v1/..., so the version is added here, in one place.
function versioned(path) {
  return path.startsWith("/api/") && !path.startsWith(API_V1 + "/") ? API_V1 + path.slice(4) : path;
}

// One refresh at a time, however many requests found the access token expired together.
// true = got a new access token, false = the server says this login is over, null = could not find out (keep the login)
let refreshing = null;
function refreshAccess() {
  const refresh = getRefreshToken();
  if (!refresh) return Promise.resolve(false);
  if (!refreshing) {
    refreshing = fetch(BASE + API_V1 + "/auth/refresh", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: refresh }),
    })
      .then(async (res) => {
        if (res.ok) { setToken((await res.json()).token); return true; }
        return res.status === 401 || res.status === 403 ? false : null;
      })
      .catch(() => null)
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function request(path, { method = "GET", body } = {}, retried = false) {
  const url = versioned(path);
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const isAuthCall = url.startsWith(API_V1 + "/auth/login") || url.startsWith(API_V1 + "/auth/refresh");
  if (res.status === 401 && token && isViewMode()) {
    // A "view as" tab has no refresh token: when the view ends, say so (the admin's own login is left alone)
    window.dispatchEvent(new Event("wlc-view-ended"));
  } else if (res.status === 401 && token && !retried && !isAuthCall) {
    // The access token ran out (or this login was ended elsewhere): try to renew it once, then repeat the request.
    const renewed = await refreshAccess();
    if (renewed) return request(path, { method, body }, true);
    if (renewed === false) {
      clearSession();
      window.dispatchEvent(new Event("wlc-logout"));   // AuthProvider shows the login page
    }
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    let msg = data.detail || res.statusText;
    if (Array.isArray(msg)) msg = msg.map((d) => `${(d.loc || []).slice(-1)[0]}: ${d.msg}`).join(", ");
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res;
}

export async function api(path, opts) {
  const res = await request(path, opts);
  if (res.status === 204) return null;
  return res.json().catch(() => ({}));
}

// A list with its total (the X-Total-Count header), for pages that show "1–50 of 230".
export async function apiList(path) {
  const res = await request(path);
  const items = await res.json().catch(() => []);
  const total = Number(res.headers.get("X-Total-Count"));
  return { items, total: Number.isFinite(total) && res.headers.get("X-Total-Count") !== null ? total : items.length };
}

export async function apiText(path, opts) {
  return (await request(path, opts)).text();
}

export async function apiBytes(path, opts) {
  return new Uint8Array(await (await request(path, opts)).arrayBuffer());
}

// Save text or bytes as a file on the user's computer
export function saveFile(name, data, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
