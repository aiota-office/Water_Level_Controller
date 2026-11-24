// Release notes ("what's new"): comparing versions and picking the notes a role should see.
// A note is a text for everyone, or { text, roles: [...] } for some roles only.

// 1 if a is newer than b, -1 if older, 0 if the same. Versions look like "0.4.0".
export function cmpVersion(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// The releases newer than `version`, newest first.
export function releasesSince(releases, version) {
  return (releases || []).filter((r) => cmpVersion(r.version, version) > 0)
    .sort((x, y) => cmpVersion(y.version, x.version));
}

export function releaseOf(releases, version) {
  return (releases || []).find((r) => r.version === version) || null;
}

// The notes of one release that this role should see.
export function notesFor(release, role) {
  return (release?.notes || [])
    .filter((n) => typeof n === "string" || !n.roles || n.roles.includes(role))
    .map((n) => (typeof n === "string" ? n : n.text));
}
