// Makes an answer easy to listen to: writes out units, dates and IDs the way a person would say them, and
// chooses the clearest voice the device has.
const MONTHS = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Sept: "September", Oct: "October", Nov: "November", Dec: "December" };

export function speechText(text, lang = "en") {
  let s = String(text || "")
    .replace(/[*_#`>~]/g, "")
    .replace(/[•●·]/g, ",")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\(([^)]{1,40})\)/g, ", $1, ")
    .replace(/\n+/g, ". ");
  // Device IDs such as MC-E5965C or SN-1A2B3C: say each letter and digit
  s = s.replace(/\b([A-Z]{2,3})-([A-Z0-9]{4,})\b/g, (_, a, b) => `${a.split("").join(" ")}, ${b.split("").join(" ")}`);
  s = s.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\b/g, (_, d, m) => `${d} ${MONTHS[m]}`);
  s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, "$1 $2");
  s = s.replace(/%/g, " percent");
  if (lang === "en") {
    s = s.replace(/\bIST\b/g, "India time")
      .replace(/\bRs\.?\s?(\d[\d,.]*)/g, "$1 rupees")
      .replace(/(\d)\s?kWh\b/gi, "$1 kilowatt hours")
      .replace(/(\d)\s?HP\b/g, "$1 horsepower")
      .replace(/(\d)\s?dBm\b/g, "$1 decibels")
      .replace(/(\d)\s?mV\b/g, "$1 millivolts")
      .replace(/(\d)\s?cm\b/g, "$1 centimetres")
      .replace(/(\d)\s?(?:min|mins)\b/g, "$1 minutes")
      .replace(/(\d)\s?h\b/g, "$1 hours")
      .replace(/(\d)\s?s\b/g, "$1 seconds")
      .replace(/(\d)\s?(?:L|l)\b/g, "$1 litres")
      .replace(/\bWi-?Fi\b/gi, "Wi Fi")
      .replace(/\bGMIN\b/g, "ground tank minimum")
      .replace(/\bMAXRUN\b/g, "longest run time")
      .replace(/\bMINOFF\b/g, "rest time")
      .replace(/\bESP32\b/g, "E S P 32")
      .replace(/\bLoRa\b/g, "Lora")
      .replace(/\bSMS\b/g, "S M S")
      .replace(/\bAI\b/g, "A I")
      .replace(/\bOTA\b/g, "over the air")
      .replace(/\bQR\b/g, "Q R");
  }
  return s.replace(/(^|\s)-(\d)/g, "$1minus $2").replace(/,\s*([;.!?])/g, "$1").replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ").replace(/\s+([,.!?;])/g, "$1").trim();
}

// One short sentence at a time: clearer, with natural pauses, and long answers don't get cut off
export function sentences(text) {
  const parts = text.split(/(?<=[.!?;])\s+/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (p.length <= 160) { out.push(p); continue; }
    let cur = "";
    for (const piece of p.split(/(?<=,)\s+/)) {
      if ((cur + " " + piece).length > 160 && cur) { out.push(cur.trim()); cur = piece; } else cur += " " + piece;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

// The clearest voice for a language: neural ("Natural", "Online") first, then Google, then the rest
export function bestVoice(voices, code) {
  const lang2 = code.slice(0, 2).toLowerCase();
  const mine = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang2));
  const score = (v) => {
    const n = v.name.toLowerCase();
    let sc = 0;
    if (v.lang.toLowerCase().replace("_", "-") === code.toLowerCase()) sc += 10;
    if (/natural|neural/.test(n)) sc += 100;
    if (/online/.test(n)) sc += 60;
    if (/google/.test(n)) sc += 40;
    if (v.localService === false) sc += 15;
    if (/female|heera|neerja|swara|zira|aria|jenny/.test(n)) sc += 3;
    return sc;
  };
  return (mine.length ? mine : voices).slice().sort((a, b) => score(b) - score(a))[0] || null;
}
