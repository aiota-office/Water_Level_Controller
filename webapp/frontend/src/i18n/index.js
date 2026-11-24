// Languages for the owner's pages: English, Hindi, Marathi and Kannada. The English sentence itself is the key:
// t("Turn ON") gives "चालू करें" in Hindi, and the English text if a translation is missing. Words like {time}
// are filled in: t("Next ON at {time}", { time: "17:21" }).
import { useSyncExternalStore } from "react";
import { useAuth } from "../auth.jsx";
import { DICT } from "./dict.js";

const KEY = "wlc_lang";
export const LANGS = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "mr", label: "मराठी" },
  { code: "kn", label: "ಕನ್ನಡ" },
];

function read() {
  try { const v = localStorage.getItem(KEY); return LANGS.some((l) => l.code === v) ? v : "en"; } catch { return "en"; }
}
let current = read();
const subs = new Set();

export function setLang(code) {
  if (!LANGS.some((l) => l.code === code)) return;
  current = code;
  try { localStorage.setItem(KEY, code); } catch { /* storage blocked */ }
  subs.forEach((f) => f());
}

export function translate(lang, text, vars) {
  let out = (lang !== "en" && DICT[lang]?.[text]) || text;
  if (vars) out = out.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ""));
  return out;
}

export function useLang() {
  const lang = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  const { user } = useAuth();
  return user?.role === "owner" ? lang : "en";    // only the owner's pages are translated
}

export function useT() {
  const lang = useLang();
  return (text, vars) => translate(lang, text, vars);
}
