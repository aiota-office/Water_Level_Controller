import Brand, { BrandMark } from "./Brand.jsx";
import Slogan from "./Slogan.jsx";
import { Fragment, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { api, isViewMode } from "../api.js";
import { endView, useAuth } from "../auth.jsx";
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
import AssistantPanel, { AskAiButton, useAssistant } from "./AssistantPanel.jsx";

const seenKey = (id) => `wlc_help_seen_${id}`;
const hiddenKey = "wlc_hidden_announcements";

// Messages from the admin for this login (maintenance, news). Each can be hidden; a hidden one stays hidden.
function Announcements() {
  const [items, setItems] = useState([]);
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(localStorage.getItem(hiddenKey) || "[]"); } catch { return []; } });
  useEffect(() => {
    let live = true;
    const load = () => api("/api/announcements").then((a) => live && setItems(a || [])).catch(() => {});
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => { live = false; clearInterval(t); };
  }, []);
  const hide = (id) => {
    const next = [...hidden, id].slice(-50);
    setHidden(next);
    try { localStorage.setItem(hiddenKey, JSON.stringify(next)); } catch { /* storage blocked */ }
  };
  const shown = items.filter((a) => !hidden.includes(a.id));
  if (!shown.length) return null;
  return (
    <div className="announce-stack">
      {shown.map((a) => (
        <div key={a.id} className={`announce announce-${a.level}`} role="status">
          <Icon name={a.level === "info" ? "megaphone" : "alert"} size={18} />
          <span>{a.text}</span>
          <button type="button" className="announce-x" onClick={() => hide(a.id)} aria-label="Hide this message"><Icon name="x" size={16} /></button>
        </div>
      ))}
    </div>
  );
}

// Frame shared by every page of one login: sidebar (bottom bar on phones), top bar, Help button.
export default function RoleLayout({ role }) {
  const r = ROLES[role];
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [help, setHelp] = useState(false);
  const [askAi, setAskAi] = useState(false);
  const t = useT();
  const viewing = isViewMode();
  const aiOn = useAssistant() && !viewing;          // the AI helper, when the admin switched it on
  const { available: updateReady } = useAppUpdate();   // a newer version of the app is on the server
  const dot = updateReady ? <span className="update-dot" role="img" aria-label="Update available" title="Update available" /> : null;
  const hasTour = role !== "admin";

  // The walkthrough opens by itself on the first login, and can be replayed from the Help button.
  // (Not in an admin's read-only view of someone else, and the admin's help is the Roles and access page.)
  useEffect(() => {
    if (!hasTour || viewing) return;
    let seen = false;
    try { seen = !!localStorage.getItem(seenKey(user.id)); } catch { /* storage blocked */ }
    if (!seen) setHelp(true);
  }, [user.id, hasTour, viewing]);

  function closeHelp() {
    setHelp(false);
    if (viewing) return;
    try { localStorage.setItem(seenKey(user.id), "1"); } catch { /* storage blocked */ }
  }
  const openHelp = () => (hasTour ? setHelp(true) : nav(`/${role}/roles`));

  const hasProfile = r.nav.some((n) => n.to === "profile");
  const phoneNav = r.more ? [...r.nav.filter((n) => n.mobile), r.more] : r.nav;
  return (
    <div className={`shell shell-${role}${viewing ? " is-viewing" : ""}`} style={{ "--role": r.color }}>
      {role === "developer" && <DevBackground />}
      {role === "technician" && <TechBackground />}
      {role === "owner" && <WaterBackground />}
      <aside className="sidebar">
        <div className="brand"><Brand /></div>
        <Slogan variant="side" />
        <div className="role-chip">{r.label}</div>
        <nav className="side-nav">
          {r.nav.map((n, i) => (
            <Fragment key={n.to}>
              {n.group && n.group !== r.nav[i - 1]?.group && <div className="side-group">{n.group}</div>}
              <NavLink to={n.to} end={n.to === ""} className={({ isActive }) => (isActive ? "active" : "")}>
                <Icon name={n.icon} /><span>{t(n.label)}</span>{n.to === "profile" && dot}
              </NavLink>
            </Fragment>
          ))}
        </nav>
        <div className="side-foot">
          {hasProfile ? (
            <Link to={`/${role}/profile`} className="side-user">
              <Avatar user={user} size={38} />{dot}
              <span className="ellipsis"><strong>{user.name || "Add your name"}</strong><small>{user.email}</small></span>
            </Link>
          ) : <div className="muted small ellipsis">{user.name || user.email}</div>}
          <button className="ghost" onClick={() => { logout(); if (!viewing) nav("/"); }}>
            <Icon name="logout" size={16} /> {viewing ? "Close this view" : t("Log out")}
          </button>
        </div>
      </aside>

      <div className="main">
        {viewing && (
          <div className="view-banner" role="status">
            <Icon name="eye" size={18} />
            <span>Read-only view of <strong>{user.name || user.email}</strong> ({r.label}). Nothing can be changed here.</span>
            <button type="button" onClick={endView}>Close view</button>
          </div>
        )}
        <header className="topbar">
          <div className="brand mobile-only"><BrandMark />{r.short}</div>
          <div className="grow" />
          {!viewing && <InstallButton />}
          {role === "owner" && <LangSwitch />}
          <ThemeToggle />
          {aiOn && <AskAiButton onClick={() => setAskAi(true)} />}
          <button className="help-btn" onClick={openHelp} aria-label={t("Help")}><Icon name="help" size={18} /> <span className="help-text">{t("Help")}</span></button>
          {hasProfile && <Link to={`/${role}/profile`} className="mobile-only top-avatar" aria-label="Profile"><Avatar user={user} size={34} />{dot}</Link>}
          <button className="ghost mobile-only" onClick={() => { logout(); if (!viewing) nav("/"); }} aria-label={viewing ? "Close this view" : "Log out"}><Icon name="logout" size={18} /></button>
        </header>
        <main className="content">
          <Announcements />
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav">
        {phoneNav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === ""} className={({ isActive }) => (isActive ? "active" : "")}>
            <Icon name={n.icon} /><span>{t(n.label)}</span>{n.to === "profile" && dot}
          </NavLink>
        ))}
      </nav>

      {help && hasTour && <HelpTour role={role} onClose={closeHelp} />}
      {askAi && <AssistantPanel role={role} onClose={() => setAskAi(false)} />}
    </div>
  );
}
