import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { ROLES } from "../roles.js";
import Avatar from "./Avatar.jsx";
import DevBackground from "./DevBackground.jsx";
import Icon from "./Icon.jsx";
import TechBackground from "./TechBackground.jsx";
import LangSwitch from "./LangSwitch.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import { useT } from "../i18n/index.js";
import WaterBackground from "./WaterBackground.jsx";
import HelpTour from "./help/HelpTour.jsx";
import { InstallButton } from "./InstallApp.jsx";
import { useAppUpdate } from "../update.js";

const seenKey = (id) => `wlc_help_seen_${id}`;

// Frame shared by every page of one login: sidebar (bottom bar on phones), top bar, Help button.
export default function RoleLayout({ role }) {
  const r = ROLES[role];
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [help, setHelp] = useState(false);
  const t = useT();
  const { available: updateReady } = useAppUpdate();   // a newer version of the app is on the server
  const dot = updateReady ? <span className="update-dot" role="img" aria-label="Update available" title="Update available" /> : null;

  // The walkthrough opens by itself on the first login, and can be replayed from the Help button.
  useEffect(() => {
    let seen = false;
    try { seen = !!localStorage.getItem(seenKey(user.id)); } catch { /* storage blocked */ }
    if (!seen) setHelp(true);
  }, [user.id]);

  function closeHelp() {
    setHelp(false);
    try { localStorage.setItem(seenKey(user.id), "1"); } catch { /* storage blocked */ }
  }

  const hasProfile = r.nav.some((n) => n.to === "profile");
  return (
    <div className={`shell shell-${role}`} style={{ "--role": r.color }}>
      {role === "developer" && <DevBackground />}
      {role === "technician" && <TechBackground />}
      {role === "owner" && <WaterBackground />}
      <aside className="sidebar">
        <div className="brand"><span className="drop" aria-hidden="true" />Water Level Controller</div>
        <div className="role-chip">{r.label}</div>
        <nav className="side-nav">
          {r.nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === ""} className={({ isActive }) => (isActive ? "active" : "")}>
              <Icon name={n.icon} /><span>{t(n.label)}</span>{n.to === "profile" && dot}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          {hasProfile ? (
            <Link to={`/${role}/profile`} className="side-user">
              <Avatar user={user} size={38} />{dot}
              <span className="ellipsis"><strong>{user.name || "Add your name"}</strong><small>{user.email}</small></span>
            </Link>
          ) : <div className="muted small ellipsis">{user.name || user.email}</div>}
          <button className="ghost" onClick={() => { logout(); nav("/"); }}><Icon name="logout" size={16} /> {t("Log out")}</button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="brand mobile-only"><span className="drop" aria-hidden="true" />{r.short}</div>
          <div className="grow" />
          <InstallButton />
          {role === "owner" && <LangSwitch />}
          <ThemeToggle />
          <button className="help-btn" onClick={() => setHelp(true)} aria-label={t("Help")}><Icon name="help" size={18} /> <span className="help-text">{t("Help")}</span></button>
          {hasProfile && <Link to={`/${role}/profile`} className="mobile-only top-avatar" aria-label="Profile"><Avatar user={user} size={34} />{dot}</Link>}
          <button className="ghost mobile-only" onClick={() => { logout(); nav("/"); }} aria-label="Log out"><Icon name="logout" size={18} /></button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav">
        {r.nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === ""} className={({ isActive }) => (isActive ? "active" : "")}>
            <Icon name={n.icon} /><span>{t(n.label)}</span>{n.to === "profile" && dot}
          </NavLink>
        ))}
      </nav>

      {help && <HelpTour role={role} onClose={closeHelp} />}
    </div>
  );
}
