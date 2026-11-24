// Language picker for the owner's top bar.
import { LANGS, setLang, useLang } from "../i18n/index.js";

export default function LangSwitch() {
  const lang = useLang();
  return (
    <select className="lang-switch" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
      {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
    </select>
  );
}
