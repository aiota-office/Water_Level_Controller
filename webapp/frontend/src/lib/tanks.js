// What a sensor measures: O overhead tank, G ground-level tank, X other (a tank the technician names).
// An "other" tank is shown in the web app only; the motor logic never uses it.
export const TANK_TYPES = [
  { v: "O", t: "Overhead tank" },
  { v: "G", t: "Ground-level tank" },
  { v: "X", t: "Other (type the name)" },
];

export const LABEL_MAX = 40;

export const tankName = (type, label) =>
  type === "G" ? "Ground-level tank" : type === "X" ? (String(label || "").trim() || "Other tank") : "Overhead tank";

export const tankIcon = (type) => (type === "G" ? "ground" : "tank");

// The word the controller and sensor firmware use
export const tankWord = (type) => (type === "G" ? "GROUND" : type === "X" ? "OTHER" : "OVERHEAD");

// Firmware older than controller 0.3.7 / sensor 0.2.1 only knows ground and overhead
export const OTHER_MIN_FW = { motor: "0.3.7", sensor: "0.2.1" };
