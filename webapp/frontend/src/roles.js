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

export const ROLE_ORDER = ["owner", "technician", "supporter", "developer"];
