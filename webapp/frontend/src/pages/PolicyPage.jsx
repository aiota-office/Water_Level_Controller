// /privacy, /terms and /cookies: the policy text from policies.js, with the site footer below.
import { useEffect } from "react";
import { Link, Navigate } from "react-router-dom";
import Brand from "../components/Brand.jsx";
import Icon from "../components/Icon.jsx";
import SiteFooter from "../components/SiteFooter.jsx";
import ThemeToggle from "../components/ThemeToggle.jsx";
import { POLICIES, UPDATED } from "../policies.js";

export default function PolicyPage({ kind }) {
  const doc = POLICIES[kind];
  useEffect(() => {
    if (!doc) return undefined;
    document.title = `${doc.title} · JALOTA`;
    window.scrollTo(0, 0);
    return () => { document.title = "JALOTA"; };
  }, [doc]);
  if (!doc) return <Navigate to="/" replace />;
  return (
    <div className="policy-page">
      <header className="policy-top">
        <Link to="/" className="policy-brand" aria-label="JALOTA home"><Brand /></Link>
        <ThemeToggle />
      </header>
      <main className="policy-main">
        <Link to="/" className="policy-back"><Icon name="back" size={16} /> Home</Link>
        <h1>{doc.title}</h1>
        <p className="muted small">Last updated {UPDATED}</p>
        <p className="policy-intro">{doc.intro}</p>
        {doc.sections.map((s) => (
          <section key={s.h} className="policy-sec">
            <h2>{s.h}</h2>
            {s.p?.map((t) => <p key={t}>{t}</p>)}
            {s.ul && <ul>{s.ul.map((t) => <li key={t}>{t}</li>)}</ul>}
            {s.p2 && <p>{s.p2}</p>}
          </section>
        ))}
        <nav className="policy-others" aria-label="Other policies">
          {Object.entries(POLICIES).filter(([k]) => k !== kind).map(([k, d]) => <Link key={k} to={`/${k}`}>{d.title}</Link>)}
        </nav>
      </main>
      <SiteFooter />
    </div>
  );
}
