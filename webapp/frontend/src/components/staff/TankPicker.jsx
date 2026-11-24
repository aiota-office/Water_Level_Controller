// Drop-down for what a sensor measures. "Other" asks for the tank's name.
import { LABEL_MAX, TANK_TYPES } from "../../lib/tanks.js";

export default function TankPicker({ type, label, onChange, className = "" }) {
  return (
    <span className={`tank-picker ${className}`}>
      <select value={type} onChange={(e) => onChange({ tank_type: e.target.value, label })} aria-label="Which tank this sensor measures">
        {TANK_TYPES.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
      </select>
      {type === "X" && (
        <input value={label || ""} maxLength={LABEL_MAX} placeholder="Name it, e.g. Borewell tank" aria-label="Name of the tank"
          onChange={(e) => onChange({ tank_type: type, label: e.target.value })} />
      )}
    </span>
  );
}
