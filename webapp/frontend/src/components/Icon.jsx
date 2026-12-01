// Small line icons used in the navigation
const PATHS = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2",
  lock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2",
  ruler: "M8 3h8v18H8zM8 7h3M8 11h4M8 15h3M8 19h4",
  chat: "M4 5h16v11H8l-4 4z",
  chart: "M4 20V10m6 10V4m6 16v-7m4 7H2",
  plus: "M12 4v16M4 12h16",
  user: "M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm-8 9a8 8 0 0 1 16 0",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10a7 7 0 0 1 14 0m1-10a3 3 0 1 0 0-6m2 16a6 6 0 0 0-3-5",
  inbox: "M3 13l3-8h12l3 8v6H3zm0 0h5l1 3h6l1-3h5",
  code: "M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16",
  chip: "M7 7h10v10H7zM9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-2.5-12a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14m0 3h.01",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4m-4-4h11",
  back: "M15 5l-7 7 7 7",
  usb: "M12 2v14m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 6l4-4 4 4M7 10v2l5 3m5-6v3l-5 3",
  wifi: "M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
  next: "M9 5l7 7-7 7",
  play: "M7 4l13 8-13 8z",
  stop: "M6 6h12v12H6z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  gauge: "M4 17a8 8 0 1 1 16 0M12 17l4-6M7 13.5l1 .6M12 9v1M17 13.5l-1 .6",
  wrench: "M15 4a5 5 0 0 0-5.6 6.6L3 17l4 4 6.4-6.4A5 5 0 0 0 20 9l-3 3-3-1-1-3z",
  tank: "M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3v12c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 6c0 1.7 3.1 3 7 3s7-1.3 7-3M5 13c2 1.3 4.3 2 7 2s5-.7 7-2",
  ground: "M3 20h18M5 20V10h14v10M5 14h14M9 10V6h6v4",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2",
  shield: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6zM9 12l2 2 4-4",
  antenna: "M12 10v11M8 21h8M8.5 6.5a5 5 0 0 1 7 0M5.5 3.5a9 9 0 0 1 13 0M12 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3",
  check: "M5 12.5l4.5 4.5L19 7",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-10v6m0-9.5h.01",
  save: "M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7",
  alert: "M12 3l10 18H2zM12 10v5m0 3h.01",
  mail: "M3 6h18v12H3zM3 7l9 7 9-7",
  phone: "M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z",
  drop: "M12 3s7 7.5 7 12a7 7 0 0 1-14 0c0-4.5 7-12 7-12z",
  pulse: "M3 12h4l3-7 4 14 3-7h4",
  install: "M12 3v12M7 10l5 5 5-5M5 21h14",
  mobile: "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2",
  menu: "M4 6h16M4 12h16M4 18h16",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  download: "M12 3v12M7 10l5 5 5-5M4 21h16",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 3l-4.35-4.35",
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  megaphone: "M3 10v4h4l7 5V5L7 10zm14-2a5 5 0 0 1 0 8",
  x: "M6 6l12 12M18 6L6 18",
};

export default function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] || PATHS.home} />
    </svg>
  );
}
