import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";

// App updates ("update available" in Profile). The version comes from release-notes.json (newest entry first).
// Every build, and every start of the dev server, gets its own build ID; it is compiled into the app and also written
// to /version.json. A running app asks for /version.json now and then: a different build ID means a newer version.
// To announce a release: add an entry at the top of release-notes.json (new version number, short plain notes), build.
const here = path.dirname(fileURLToPath(import.meta.url));
function appVersion() {
  const notesFile = path.join(here, "release-notes.json");
  const readNotes = () => fs.readFileSync(notesFile, "utf8");
  const version = JSON.parse(readNotes())[0].version;
  const builtAt = new Date().toISOString();
  const started = Date.now().toString(36);
  // Fixed once, when the build (or the dev server) starts. The app has this ID compiled in and /version.json repeats it,
  // so the two always agree until a new build or a restart. (Computing it again on every request made a dev server
  // report "update available" forever after release-notes.json was edited, and reloading could never fix that.)
  const BUILD = `${version}.${started}.${crypto.createHash("sha1").update(readNotes()).digest("hex").slice(0, 8)}`;
  const buildId = () => BUILD;
  const versionFile = () => {
    const releases = JSON.parse(readNotes());     // the notes are read each time, so a dev server shows edits to them
    return JSON.stringify({ version, build: buildId(), builtAt, releases: releases.slice(0, 10) });
  };
  return {
    name: "app-version",
    config: () => ({ define: {
      __APP_VERSION__: JSON.stringify(version), __APP_BUILD__: JSON.stringify(buildId()), __APP_BUILT_AT__: JSON.stringify(builtAt),
    } }),
    generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: versionFile() }); },
    configureServer(server) {      // the dev server (also used on the LAN) answers the same question
      server.middlewares.use("/version.json", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(versionFile());
      });
    },
  };
}

// LAN mode (another laptop on the same Wi-Fi): set LAN_HTTPS=1 and VITE_API_URL=/ .
// The page is served over https (USB/Web Serial only works on https or localhost) and
// /api is passed on to the backend on this laptop (BACKEND_URL), so the other laptop
// only needs this one address.
const lan = process.env.LAN_HTTPS === "1";
const backend = process.env.BACKEND_URL || "http://localhost:8000";

// Public address through a Cloudflare tunnel (https://<name>.trycloudflare.com): the app is built with VITE_API_URL=/
// and served by `vite preview`, which passes /api on to the backend, so the phone needs only the tunnel address.
const tunnelHosts = [".trycloudflare.com"];

export default defineConfig({
  plugins: [react(), appVersion(), ...(lan ? [basicSsl()] : [])],
  server: {
    port: 5173,
    host: true,
    allowedHosts: tunnelHosts,
    proxy: { "/api": { target: backend, changeOrigin: true } },
  },
  preview: {
    port: 5176,
    host: "127.0.0.1",          // only the tunnel (on this PC) reaches it
    allowedHosts: tunnelHosts,
    proxy: { "/api": { target: backend, changeOrigin: true } },
  },
});
