import { createContext, useContext, useEffect, useState } from "react";
import { api, clearSession, getRefreshToken, getToken, setRefreshToken, setToken } from "./api.js";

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
    window.addEventListener("wlc-logout", ended);
    return () => window.removeEventListener("wlc-logout", ended);
  }, []);

  async function login(email, password, role) {
    const res = await api("/api/auth/login", { method: "POST", body: { email, password, role } });
    setToken(res.token);
    setRefreshToken(res.refresh_token);
    setUser(res.user);
    return res.user;
  }
  function logout() {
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

  return <AuthCtx.Provider value={{ user, checking, login, logout, updateProfile }}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}
