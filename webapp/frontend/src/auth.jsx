import { createContext, useContext, useEffect, useState } from "react";
import { api, clearSession, getRefreshToken, getToken, isViewMode, setRefreshToken, setToken, setViewToken } from "./api.js";

// Leave an admin's read-only "view as" tab: forget its token (only this tab had it) and close the tab if the browser
// allows it, otherwise show the page that says the view is over.
export function endView() {
  setViewToken(null);
  window.close();
  setTimeout(() => window.location.assign("/view-ended"), 150);
}

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(!!getToken());

  useEffect(() => {
    if (!getToken()) return;
    api("/api/auth/me")
      .then(setUser)
      .catch(() => clearSession())
      .finally(() => setChecking(false));
  }, []);

  // api.js says so when the server ended this login (logged out elsewhere, password changed, session expired)
  useEffect(() => {
    const ended = () => setUser(null);
    const viewOver = () => { setViewToken(null); window.location.assign("/view-ended"); };
    window.addEventListener("wlc-logout", ended);
    window.addEventListener("wlc-view-ended", viewOver);
    return () => { window.removeEventListener("wlc-logout", ended); window.removeEventListener("wlc-view-ended", viewOver); };
  }, []);

  function start(res) {
    setToken(res.token);
    setRefreshToken(res.refresh_token);
    setUser(res.user);
    return res.user;
  }
  // Returns the user, or { twoStep: true, ticket } when the account asks for a code from an authenticator app next
  async function login(email, password, role) {
    const res = await api("/api/auth/login", { method: "POST", body: { email, password, role } });
    if (res.two_step) return { twoStep: true, ticket: res.ticket };
    return start(res);
  }
  async function loginTwoStep(ticket, code) {
    return start(await api("/api/auth/login/two-step", { method: "POST", body: { ticket, code } }));
  }
  async function refreshUser() {
    try { setUser(await api("/api/auth/me")); } catch { /* the next request will say if the login ended */ }
  }
  function logout() {
    if (isViewMode()) { endView(); return; }   // a "view as" tab: end the view only, never the admin's own login
    // Tell the server, so both tokens stop working at once (not waiting for the answer: this works offline too)
    api("/api/auth/logout", { method: "POST", body: { refresh_token: getRefreshToken() } }).catch(() => {});
    clearSession();
    setUser(null);
  }

  // Save your own name / phone / photo
  async function updateProfile(body) {
    const u = await api("/api/auth/me", { method: "PATCH", body });
    setUser(u);
    return u;
  }

  return <AuthCtx.Provider value={{ user, checking, login, loginTwoStep, refreshUser, logout, updateProfile }}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}
