// The four logins: what each one is for and which pages it has.
export const ROLES = {
  owner: {
    label: "User / Owner",
    short: "Owner",
    tagline: "See your water level, run and schedule the motor",
    color: "#2f9be0",
    color2: "#6a7bf0",
    nav: [
      { to: "", label: "Dashboard", icon: "home" },
      { to: "schedules", label: "Schedules", icon: "clock" },
      { to: "requests", label: "Help requests", icon: "chat" },
      { to: "analytics", label: "Analytics", icon: "chart" },
      { to: "profile", label: "Profile", icon: "user" },
    ],
  },
  technician: {
    label: "Technician",
    short: "Technician",
    tagline: "Create users, install devices, write Wi-Fi and thresholds",
    color: "#22a55b",
    color2: "#17a2b8",
    nav: [
      { to: "", label: "Dashboard", icon: "home" },
      { to: "install", label: "New installation", icon: "plus" },
      { to: "users", label: "My users", icon: "users" },
      { to: "requests", label: "Requests", icon: "chat" },
      { to: "analytics", label: "Analytics", icon: "chart" },
      { to: "profile", label: "Profile", icon: "user" },
    ],
  },
  supporter: {
    label: "Supporter",
    short: "Supporter",
    tagline: "Solve the cases a technician could not",
    color: "#e08a1e",
    color2: "#e0527a",
    nav: [
      { to: "", label: "Request queue", icon: "inbox" },
      { to: "users", label: "All users", icon: "users" },
      { to: "map", label: "Map", icon: "target" },
      { to: "install", label: "Setup tool", icon: "plus" },
      { to: "analytics", label: "Analytics", icon: "chart" },
      { to: "profile", label: "Profile", icon: "user" },
    ],
  },
  developer: {
    label: "Developer",
    short: "Developer",
    tagline: "Generate code and firmware, upload it to the PCB",
    color: "#7a5ce0",
    color2: "#e052c0",
    nav: [
      { to: "", label: "Devices", icon: "chip" },
      { to: "firmware", label: "New firmware", icon: "bolt" },
      { to: "library", label: "Firmware library", icon: "code" },
      { to: "analytics", label: "Analytics", icon: "chart" },
      { to: "profile", label: "Profile", icon: "user" },
    ],
  },
};

// The Admin runs the whole service. It logs in at /admin/login and is never offered on the home page (not in ROLE_ORDER).
// Its sidebar is grouped (`group`); on phones the bottom bar shows the `mobile` pages and "More".
ROLES.admin = {
  label: "Admin",
  short: "Admin",
  tagline: "Run the whole service: people, devices, requests and settings",
  color: "#0e7490",
  color2: "#4f46e5",
  nav: [
    { to: "", label: "Dashboard", icon: "home", group: "Overview", mobile: true },
    { to: "control-room", label: "Control room", icon: "monitor", group: "Overview" },
    { to: "users", label: "People", icon: "users", group: "People", mobile: true },
    { to: "roles", label: "Roles and access", icon: "lock", group: "People" },
    { to: "devices", label: "Devices", icon: "chip", group: "Fleet", mobile: true },
    { to: "map", label: "Sites map", icon: "target", group: "Fleet" },
    { to: "stock", label: "Hardware stock", icon: "install", group: "Fleet" },
    { to: "requests", label: "Requests", icon: "inbox", group: "Support", mobile: true },
    { to: "alerts", label: "Alerts", icon: "alert", group: "Support" },
    { to: "enquiries", label: "Enquiries", icon: "mail", group: "Support" },
    { to: "firmware", label: "Firmware", icon: "bolt", group: "Firmware" },
    { to: "reports", label: "Reports", icon: "chart", group: "Insights" },
    { to: "audit", label: "Audit log", icon: "clock", group: "Insights" },
    { to: "health", label: "System health", icon: "pulse", group: "System" },
    { to: "settings", label: "Settings", icon: "wrench", group: "System" },
    { to: "profile", label: "Profile", icon: "user", group: "System" },
  ],
  more: { to: "more", label: "More", icon: "menu" },
};

export const ROLE_ORDER = ["owner", "technician", "supporter", "developer"];
