# JALOTA: Web App (local PC)

React (frontend) + FastAPI (backend) + PostgreSQL (database). Everything runs on your PC.

```
webapp/
  backend/    FastAPI API: logins, users, devices, commands, schedules, issues, analytics
  frontend/   React screens: one login, dashboard by role
```

## 1. Install once

| Software | Version | Notes |
|---|---|---|
| Python | 3.11 or newer | Tick "Add Python to PATH" while installing |
| Node.js | 20 LTS or newer | |
| PostgreSQL | 15 or newer | Remember the password you set for user `postgres` |

## 2. Create the database

Open **SQL Shell (psql)** (installed with PostgreSQL), log in as `postgres`, then run:

```sql
CREATE USER wlc WITH PASSWORD 'wlc';
CREATE DATABASE wlc OWNER wlc;
```

## 3. Start the backend

```bat
cd webapp\backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

Edit `.env`: set `JWT_SECRET` to any long random text, and set `ADMIN_EMAIL` / `ADMIN_PASSWORD` for the first developer login.

Quick self-test (uses a temporary SQLite file, so PostgreSQL isn't needed for this step):

```bat
python -m pytest -q
```

Expected result: every test passes (about 2 minutes). Then start the server:

```bat
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`--host 0.0.0.0` lets the motor controller reach the server over your Wi-Fi.
Open http://localhost:8000/docs to see and try every API endpoint.

## 4. Start the frontend (second terminal)

```bat
cd webapp\frontend
copy .env.example .env
npm install
npm run dev
```

Open http://localhost:5173. The landing page has the four logins; each one opens only its own pages.

**From another laptop on the same Wi-Fi** (for example, to plug a second board into its USB): start the frontend in LAN mode, then open `https://<this PC's IP>:5173` there in Chrome or Edge.

```bat
set LAN_HTTPS=1&& set VITE_API_URL=/&& set BACKEND_URL=http://localhost:8000&& npm run dev
```

The page is served over https because USB (Web Serial) only works on https or localhost. The certificate is self-made, so Chrome warns once: **Advanced → Proceed**. Everything under `/api` is passed on to the backend on this PC, so the other laptop needs only this one address.

## 5. The logins

| Login | Pages |
|---|---|
| **User / Owner** (`/owner`) | Dashboard (3D tanks + 3D motor, motor ON / OFF / auto, running time) · Schedules (add, edit, delete, max 4) · Help requests · Analytics (level history 24 h / 7 d / 30 d, run time per day, ON/OFF history, schedule run log) |
| **Technician** (`/technician`) | Dashboard (his users, devices online/offline, live level, motor) · New installation (7-step wizard) · My users (open a user: 3D view, levels, Wi-Fi, relays, on-site test, sensor tank details, reset password, disable, raise a request to a supporter) · Requests · Analytics |
| **Supporter** (`/supporter`) | Request queue + search any user / device ID · All users (same user pages as the technician) · Setup tool · Analytics |
| **Developer** (`/developer`) | Programmed devices · New firmware (type → device ID → view / edit the code and pins → build → upload over USB → "Programmed — not assigned") · Analytics (live) · Profile (name, round photo) |
| **Admin** (`/admin/login`, not shown on the home page) | Runs the whole service: Dashboard · People (every account) · Roles and access · Devices · Sites map · Hardware stock · Requests · Alerts · Firmware · Reports · Audit log · System health and backups · Settings and announcements. See section 13. |

A login only works on its own page: a technician account on the Owner login gets "Use the Technician login".
Every page has a **Help** button with a 3D walkthrough for that role; it opens by itself on the first login.

**USB** (reading the chip ID, flashing firmware) works two ways on the Developer page:
- **USB on this PC**: the board is plugged into the computer running the backend. Works in any browser on that PC, including the Claude app's built-in browser.
- **USB in this browser**: Web Serial, **Chrome or Edge on a computer** only.

The technician / supporter pages (Read ID, write configuration, sensor write, on-site test) offer the same two ways. "USB on this PC" needs `pyserial` in the backend (`pip install -r requirements.txt`). Reading a board over USB also marks it **Online** for 3 minutes.

## 6. First walk-through

1. Create a Technician account from the command line (see section 9).
2. **Technician** login → New installation: create the owner, add the sensors (`SN-E584F4` …) and the controller (`MC-E5965C`), link them, write the settings by USB or OTA, test, save. Note the **server key** (shown once).
3. **User / Owner** login → dashboard, schedules, help requests.

**Online status over Wi-Fi** needs motor controller firmware **0.2.0** or newer (rebuild and flash it from the Developer login). In the Write configuration step, fill in the Wi-Fi, the web app address (this PC's network address, e.g. `http://192.168.1.7:8000`) and the server key. The controller then posts its status every 30 s to `POST /api/device/report`, picks up queued commands in the reply, and shows Online. By USB: `SET SERVER http://<pc ip>:8000` and `SET KEY <key>`. Allow port 8000 through Windows Firewall so the controller can reach the PC.

### MQTT link (controller firmware 0.3.0 or newer)

The controller can report through an MQTT broker instead of calling this PC over HTTP. Commands (motor ON / OFF, settings) then reach it at once instead of on the next 30 s report.

**With AIOTA IoT Cloud (mqtt.aiota.tech).** An AIOTA device login may only use its own three topics, so the web app can't sit on that broker. The controller uses MQTT; the web app uses AIOTA's API with your AIOTA account:

1. In `backend\.env` set `AIOTA_EMAIL` and `AIOTA_PASSWORD` (the AIOTA account that owns the devices), then restart the backend. The log shows `AIOTA: signed in, listening for controller reports`.
2. On AIOTA, add one device per motor controller and copy its device ID (`dev_…`) and password.
3. Build and flash controller firmware 0.3.0 (it needs the *PubSubClient* library by Nick O'Leary).
4. For a new installation, fill in the AIOTA device ID and password in the wizard's **Write configuration** step. For an existing controller: Technician → open the user → controller → **Wi-Fi & web link**: broker address `mqtt.aiota.tech:1883`, the AIOTA device ID and its password → **Write MQTT link**. By USB: `SET MQTTID dev_…`, `SET MQTTUSER dev_…`, `SET MQTTPASS …`, `SET MQTTBASE devices/dev_…`, `SET KEY <key>`, `SET MQTT mqtt.aiota.tech:1883`.

The controller publishes its report to `devices/dev_…/telemetry` (with `overhead_pct`, `ground_pct` and `motor_on` as plain numbers, so AIOTA charts them) and `online` / `offline` to `devices/dev_…/status`. The web app's answers and commands arrive as AIOTA commands named `wlc_reply` and `wlc_cmd`. AIOTA's own `relay_on`, `relay_off` and `reboot` buttons work too (motor ON, motor OFF, restart).

Commands sent while the controller is briefly offline (for example while it reconnects to Wi-Fi) are not kept by the broker. From firmware 0.3.3 the controller reports the newest command it has taken, so the web app re-sends any command that didn't arrive (after 20 s, up to 5 times, for 15 minutes) and the controller never runs one twice. New Wi-Fi settings (SSID and password) are applied together, a few seconds after the last of them arrives.

**With a broker you run yourself** (used when `AIOTA_EMAIL` is empty):

1. In `backend\.env` set `MQTT_HOST` (and `MQTT_PORT`, `MQTT_USER`, `MQTT_PASSWORD` if the broker needs them; port 8883 uses TLS), then restart the backend. The log shows `MQTT: connected to ...`.
2. Build and flash controller firmware 0.3.0 (it needs the *PubSubClient* library by Nick O'Leary in Arduino IDE's Library Manager).
3. Technician → open the user → controller → **Wi-Fi & web link** → fill in the broker address → **Write MQTT link**. By USB: `SET MQTT <host[:port]>`, `SET MQTTUSER <name>`, `SET MQTTPASS <password>`, `SET KEY <key>`.

Topics: the controller publishes its status to `wlc/<controller ID>/telemetry` and listens on `wlc/<controller ID>/cmd`. Change the `wlc` prefix with `MQTT_TOPIC_PREFIX` in `.env` and `MQTT_PREFIX` in the sketch (they must match).

If the broker gives every device its own client ID and topics (for example client ID `dev_1234`, topics `devices/dev_1234/telemetry` and `devices/dev_1234/cmd`): fill in **Client ID** and **Topic base** (`devices/dev_1234`) on the same screen, or by USB `SET MQTTID dev_1234` and `SET MQTTBASE devices/dev_1234`. In `.env` set `MQTT_SUBSCRIBE=devices/+/telemetry`. The web app needs its **own** broker login that is allowed to read those topics and publish to the `cmd` topics, and its own `MQTT_CLIENT_ID`: a device's login can't be shared, because a broker allows one connection per client ID.

The server key travels inside each report, and the controller does not check the broker's TLS certificate, so use a broker you control, with a login. `SET MQTT OFF` goes back to HTTP (`SET SERVER`). Boards on older firmware keep working over HTTP.

## 7. Firmware builder (Developer login)

Generating and editing the code works out of the box: it fills `DEVICE_ID` into `sensor_node.ino` / `motor_controller.ino`. You can edit any line, and the pin and settings `#define`s, before building.

Building uses **Arduino IDE 2's own Arduino CLI**, found automatically, with the ESP32 core and the LoRa library installed through the IDE (Boards Manager → *esp32 by Espressif*, Library Manager → *LoRa by Sandeep Mistry*). Flashing through "USB on this PC" uses the `esptool` that comes with the ESP32 core.

The **first build takes a long time** (about 17 minutes on this PC) because it compiles the whole ESP32 core. Later builds reuse it: the app saves the compiler commands of the last full build and re-runs only the sketch compile and link (about 1.5 minutes on this PC). A library that a new firmware version starts using (for example PubSubClient) is compiled on its own and added, without a full build. If you copy or move the project folder, the saved commands are pointed at the new folder automatically.

Full builds are slow here mostly because the anti-virus scans every compiler file. Adding the `Arduino15` folder (`%LOCALAPPDATA%\Arduino15`) and `webapp\backend\firmware_builds` as exclusions in Windows Security makes them much faster; that is your call, as it lowers protection for those folders.

Optional `backend\.env` settings: `ARDUINO_CLI` and `ESPTOOL` (full paths, if they live somewhere else), `FIRMWARE_DIR` (folder holding the two sketch folders), `ARDUINO_FQBN` (default `esp32:esp32:esp32`).

If it won't connect over USB: close Arduino IDE's Serial Monitor (it keeps the port busy), then hold **BOOT** and tap **EN/RESET**.

### Firmware library (Developer → Firmware library)

All versions of `sensor_node.ino` and `motor_controller.ino` live here, so improving the firmware never means editing files on the server.
- On first start the two sketches in the project folder are imported as the **version 1 reference**.
- **Upload new version**: drop the improved `.ino` (or paste it), say what changed, and tick "Make it the active version". The app checks the file first:
  - it has `#define DEVICE_ID ""` and a new `#define FW_VERSION`;
  - it has `setup()` and `loop()`;
  - it's the right device type.
- New firmware builds from the **active** version, and you can pick any other version on the Device ID step.
- **Compare with active** shows the changed lines. **Make active** switches versions, including back to an older one. **Delete** removes any version except the last one of its type: deleting the active version makes the newest remaining one active, and boards built from a deleted version keep their build records.
- Each upload starts a **test build** in the background, which shows whether it compiles and pre-warms the build folder.

### Updating a controller over Wi-Fi (firmware 0.3.2 or newer)

Developer → **Devices** → **Update over Wi-Fi** installs the active firmware version on a motor controller that is online, without a USB cable:

1. The app builds that controller's firmware (seconds, once the version's base build exists) and sends it an `OTA <link> <md5>` command through its normal link (AIOTA, MQTT or HTTP).
2. The controller downloads the file from this PC, checks the MD5, writes it to its spare app slot and restarts. It refuses while the motor runs.
3. The new version runs on trial: it must reach the web app within 10 minutes, or the controller goes back to the previous version by itself.

The Devices page follows each update step by step: **Building → Sent → Received → Downloading → Installed → Confirmed**. If the new version never reaches the web app and the controller goes back to its old version, the page shows **rolled back**. "Downloading" and "Confirmed" are reported by firmware 0.3.6 and newer.

**Test rollback** (firmware 0.3.6 or newer) checks the safety return on a real controller. It installs the active version, then the web app stops answering that controller for about 12 minutes, so the new version can't confirm itself. After 10 minutes the controller should go back to its previous app slot by itself, and the page shows "Rollback test passed". While the test runs, the motor keeps working on its own, but commands from the app don't reach it.

**Several at once:** tick the controllers (or **Choose all ready**) and press **Update chosen**. Controllers that are offline or running their motor are skipped. The others are built and sent one after another in the background.

**Where controllers download from:** by default, this PC's network address on the backend's port. That only works on the same Wi-Fi, and the port must be allowed through Windows Firewall (the same rule the HTTP link needs). Once the web app is hosted online, set `PUBLIC_URL=https://your-address` in `.env`. Controllers then download from there, from anywhere. An https link needs firmware 0.3.6 or newer on the controller, so update older controllers from this PC first.

A controller on firmware older than 0.3.2 is flashed by USB once (Re-flash); after that it updates over Wi-Fi. Sensor nodes have no Wi-Fi and are always updated by USB.

### Controller log and dry-run stop (controller firmware 0.3.6 or newer)

- **Event log:** the controller keeps its last 30 events (motor ON/OFF, faults, Wi-Fi lost, restarts and why, updates) in flash, with the time of each. It sends any the web app hasn't confirmed with its next reports, so nothing that happened while it was offline or after a power cut is lost. Technician → the controller → **History** shows it, and the `LOG` command shows it over USB.
- **Dry-run stop:** while the motor runs, the overhead tank must rise 2% within the set time (default 10 min), or the motor stops with a fault. This catches a pump running dry, no water at the source, or a blocked pipe. Set it on the **Levels** tab ("Stop if the water isn't rising after"), or with `SET NORISE <3-120>` (`0` = off).

### Sensor battery and deep sleep (sensor firmware 0.2.0 or newer)

- **Battery:** wire the battery through a divider to GPIO 34–39 (for example `+ → 100k → GPIO 35 → 100k → GND`), then `SET BATPIN 35` and `SET BATDIV 2`. The owner's tank card shows the charge, with a warning at 20% or below.
- **Signal:** the sensor also reports how well it hears the controller, and the signal bars use the weaker direction.
- **Deep sleep** (battery power only): `SET SLEEP ON`. Between readings the ESP32 and the LoRa module sleep. After power-up or the reset button it stays awake for 3 minutes for USB setup, and any USB command keeps it awake 3 minutes more. A development board's USB chip and the ultrasonic sensor still draw power while it sleeps, so for long battery life, switch the sensor's 5 V with a transistor and use a bare ESP32 module.
- Old controllers simply ignore the new fields. The controller needs 0.3.6 to pass them on to the web app.

### Changing the Wi-Fi from the owner's page (controller firmware 0.3.8 or newer)

When the router's name or password changes, the owner types the new Wi-Fi on their dashboard (**Controller Wi-Fi → Change Wi-Fi**). The controller saves it as a **second network** and keeps the old one: it tries the first, then the second, and when the second connects it becomes the main one. A wrong password can't lock the controller out, and the owner can do it *before* changing the router, so it joins the new Wi-Fi by itself.

- Passwords are hidden in command lists and wiped from the database once the controller has taken them.
- Over USB the same thing is `SET SSID2 <name>`, `SET PASS2 <password>` (`SET SSID2 -` removes it). The report carries the network name (`wifi_ssid`, `wifi_spare`), never a password.
- If the Wi-Fi already changed and the controller is offline, the app can't reach it: the technician sets the new Wi-Fi over USB (the dashboard says so).

### Usage, summary, leak and service (owner dashboard and technician pages)

All estimates, no extra hardware. The technician fills in **Site details, usage and service** on the user's page: motor power (HP), the electricity rate (₹ per unit), each overhead tank's size (litres), the service interval and the site's position.

- **Water and electricity** (owner dashboard): litres filled = how far the overhead tank rose while the motor ran × the tank size; units = HP × 0.746 kW × hours run; cost = units × rate. Without the technician's numbers the card says what is missing instead of guessing.
- **Summary email** (owner, Profile): daily or every Sunday at about 8 pm India time, with run time, starts, problems, litres and electricity. Needs the email settings (SMTP) in `.env`.
- **Possible leak**: after the quiet hours (1–5 am India time), if the overhead tank fell by 6 % or more with the motor off, the owner gets an alert and an email, once per night.
- **Service reminders**: "service due" after the set number of months or motor hours since the last service (default 6 months / 500 hours). The owner sees a banner and gets an email, the technician sees it under "Needs attention" and gets an email. The technician presses **Serviced today** to clear it.
- **Quick actions**: **Fill to full now** (controller firmware 0.3.9+: `MOTOR FILL` runs until the tank is full, all safety stops still apply) and **Going away?** (pauses the schedules for 1–30 days, then puts them back).
- **Family logins** (owner, Profile): up to 6 extra logins that see the owner's tanks, either view-only or able to use the buttons.
- **Languages**: the owner's pages can be shown in English, Hindi, Marathi and Kannada (`frontend/src/i18n/dict.js`). The translations were not reviewed by a native speaker; please have them checked.
- **Map** (technician, supporter): every site with online / offline and alerts, from the position saved under Site details (or the one saved with the address by the location button).
- **Installation record**: **Installation record** on the user's page opens a printable page for the customer (Print / Save as PDF).

### Alerts by SMS and email (automatic)

Owners don't set anything up. When something needs attention, the web app sends a **text message (SMS)** to the phone number and an **email** to the address in the owner's account. These are what the technician typed when creating the owner, so make sure both are filled in.

- **Important:** the motor stopped with a fault, the water isn't rising (dry-run stop), or a tank is overflowing.
- **Warnings:** the overhead tank is almost empty, the ground tank is low, a sensor stopped reporting, a sensor's battery is low, or the controller has been offline for 10 minutes. When the controller is back, a "back" message follows.

Each alert is sent once when it starts, not with every report. If the same problem comes back within 30 minutes, it isn't sent again. While an alert is on, it also shows as a banner on the owner's dashboard.

Set up in `backend/.env`:

| Channel | Settings |
|---|---|
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` (the same ones "Forgot password" uses). For Gmail, use an app password. |
| SMS (India) | `SMS_PROVIDER=fast2sms` and `FAST2SMS_KEY` (fast2sms.com → Dev API). It uses the Quick SMS route, which needs no DLT registration. Each SMS costs a few rupees from your Fast2SMS wallet. |
| SMS (Twilio) | `SMS_PROVIDER=twilio`, `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_SMS_FROM`. Indian numbers need DLT registration. |
| WhatsApp (optional) | Add `whatsapp` to `ALERT_CHANNELS` and set the Twilio settings plus `TWILIO_WHATSAPP_FROM` |

To check the setup: Developer login → `http://localhost:8000/docs` → `POST /api/v1/alerts/test` with your own email and phone. It sends a test alert and says what happened on each channel. `GET /api/v1/alerts/status` shows which channels are set up. Until a channel is set up, alerts are still recorded and shown on the dashboard, just not sent.

### Uploading to the board

The app writes the same four files Arduino IDE does:
- bootloader at 0x1000;
- partitions at 0x8000;
- boot_app0 at 0xE000;
- the app at 0x10000.

The settings area (NVS, 0x9000) is left alone, so a re-flashed board keeps its tank height, offset, network and Wi-Fi. "Download full image" is a 4 MB file for blank boards only, and it erases those settings.

After an upload, the app asks the board for its JSON status and compares the device ID, firmware version and type with the build.

**"I flashed it myself"**: download the .ino, flash it from Arduino IDE (ESP32 Dev Module), close the Serial Monitor, then press "Check the board and save". The board is saved as programmed only if it reports the right ID and version. "Save without checking" records it on trust.

## 8. Demo data (optional)

To see every page filled in without touching your real database, run the backend on a separate demo database and fill it:

```bat
cd webapp\backend
set DATABASE_URL=sqlite:///./demo.db
uvicorn app.main:app --port 8000
```

In a second terminal (same folder, same `set DATABASE_URL=...`): `python seed_demo.py`. Demo logins are listed at the top of `seed_demo.py`. Stop it and start the backend normally to go back to your real data, and log out first (the demo logins don't exist there).

## 9. Staff accounts (command line)

Technician, supporter and developer accounts are managed from the backend folder:

```bat
cd webapp\backend
.venv\Scripts\activate
python manage_staff.py list
python manage_staff.py add technician ravi@example.com "Ravi" <password>
python manage_staff.py add supporter meera@example.com "Meera" <password>
python manage_staff.py password ravi@example.com <new password>
python manage_staff.py disable ravi@example.com
```

Owners are still created by technicians (and supporters) in the app.

Still to come (per the build order): passing sensor tank details over LoRa from the controller (until then sensors are written by USB), confirming Relay 2 use and manual motor control for staff.

## 10. The API (for programs and tests)

Every endpoint is listed, and can be tried, at `http://localhost:8000/docs`. The basics:

| Topic | How it works |
|---|---|
| Address | Everything is under **`/api/v1`**, e.g. `GET /api/v1/devices`. The old paths without `/v1` still work, because controllers already installed call `/api/device/report`; they are hidden from `/docs`. |
| Login | `POST /api/v1/auth/login` with `email` and `password` returns `token` (the access token) and `refresh_token`. Send the access token with every request as `Authorization: Bearer <token>`. |
| Staying logged in | The access token works for `ACCESS_MINUTES` (30). `POST /api/v1/auth/refresh` with the refresh token returns a new one; a session that is used at least once in `REFRESH_DAYS` (30) never has to log in again. The web app does this by itself. |
| Logging out | `POST /api/v1/auth/logout` ends the login at once: both tokens stop working. Changing a password, resetting one for a user, disabling an account or deleting it ends the other logins too. |
| Wrong passwords | 5 wrong tries for the same email from the same address lock that login for 15 minutes (`429`, with a `Retry-After` header and a message). One address trying many emails, and one email tried from many addresses, are limited too. Set `LOGIN_MAX_FAILURES` and `LOGIN_LOCK_MINUTES` in `.env` to change it. |
| Lists | `?limit=` and `?offset=` (users, devices, issues, alerts, commands, logs, events, firmware builds). The list is a plain array; the number of matches is in the `X-Total-Count` header. Without `limit`, the usual number comes back (200 alerts, 50 commands ...). |
| Errors | Every error is JSON: `{"detail": "what went wrong", "code": "not_found", "status": 404}`. A bad request (422) also has `errors`, the list of fields. An unexpected crash answers `500` with a `reference` that is also in the server log. |
| Who may do what | Each endpoint checks the role (developer, supporter, technician, owner) and which devices the user may see; a wrong role gets `403`. |

## 11. App updates (what users see, and how to release one)

The web app and the phone app are the same program: the phone app is the web app added to the home screen, so there is nothing to install from a store.

| Where it is open | What happens when you publish a new version |
|---|---|
| In a browser, or the home-screen app, **opened fresh** | It loads the newest version by itself (the page is always fetched from the server first). |
| **Already open**, or kept in the background on a phone | It keeps running the old version until it is reloaded, but it now asks the server every 10 minutes, when it comes back to the front, and when the connection returns. When a newer version exists, **Profile** (Owner, Technician, Developer) shows a red dot and the **App update** card shows what is new and an **Update now** button. It never reloads by itself, so nobody loses what they were typing. |
| Phone **without a connection** to the server | It opens the saved copy of the page and cannot log in, so it cannot update until the connection is back. |

**To release an update:**
1. Add an entry at the top of `frontend\release-notes.json`: a new version number, a date, a title and short plain notes. A note can be limited to some logins: `{ "text": "...", "roles": ["technician"] }`.
2. Build the public app again. Starting `backup-frontend-public` does this, or in a Command Prompt (not Git Bash, which changes the `/`): `cd webapp\frontend`, `set VITE_API_URL=/`, `npm run build`.
3. Nothing else: the dev and LAN servers follow the file by themselves, and every open app notices within 10 minutes (or when it is brought to the front).

Every build counts as an update, even if you forget to change the version number (the card then says "a newer build is ready"). The notes only decide what the card shows.

### Which phones work

The app is a web app, so it runs on **Android** and **iPhone / iPad** alike, with no store app.

| | Android | iPhone / iPad |
|---|---|---|
| Browser | Chrome, Samsung Internet, Edge, Firefox (a current version; Chrome 111 / March 2023 or newer) | Safari on **iOS 16.4 or newer** (Chrome and Edge on iPhone use Safari underneath) |
| Put it on the home screen | The **Install app** button in the top bar, or the browser menu → *Install app* / *Add to Home screen* | Safari **Share** button → *Add to Home Screen* (the app shows these steps on an iPhone) |
| Live 3D views | Yes (needs WebGL 2; every current phone has it). Phones with very little memory draw the map at normal pixel density. | Yes |
| USB setup tool (flashing boards) | No: Web Serial needs Chrome or Edge **on a computer** | No: same reason |
| Everything else (levels, motor control, schedules, alerts, profile, updates) | Yes | Yes |

An older browser still opens the app, shows a short notice, and uses plain solid cards instead of the tinted ones (`src/styles-compat.css`).
**Use a real HTTPS address for the phone app.** Phones only run the service worker (offline page, full install, "Update available") on `https://` with a certificate the phone trusts. The LAN address `https://<PC address>:5175` uses a self-made certificate, so it works in the browser but behaves like a bookmark; the public tunnel address, or a normal domain, gives the full app on both Android and iPhone.

## 12. Look and brand (JALOTA)

| What | Where |
|---|---|
| Logo files (full logo, droplet, lettering; each with a light-theme and a dark-theme version) | `frontend/public/brand/` (used through `src/components/Brand.jsx`) |
| Phone home-screen icons and the browser tab icon | `frontend/public/icons/` and `frontend/public/favicon.png` |
| App name, colours, install settings | `frontend/public/manifest.webmanifest` and `frontend/index.html` |
| The 3D digital twin (apartment block, roof tank, underground tank, pump set, pipes, control panel) | `frontend/src/components/three/SiteScene.jsx` and the parts in `frontend/src/components/three/site/` |
| Where each part stands (building size, tank positions, pipe routes) | `frontend/src/components/three/site/layout.js` |
| The 3D India map on the home page (outline, state borders, Lakshadweep, city list, order the cities light up) | `frontend/src/lib/indiaMap.js` (outline follows the Government of India's boundary; internal state borders are from Natural Earth admin-1 lines; the Lakshadweep islands are drawn larger than life so they can be seen), `frontend/src/components/IndiaImpact.jsx` (the story and the numbers; also a flat map for phones without WebGL) and `frontend/src/components/three/IndiaMap3D.jsx` (the 3D model, colours for light and dark theme) |
| The three headline numbers on the home page (installations, water saved, energy saved) | `frontend/src/siteStats.js`: type the real figures there and set `sample` to `false` to remove the "Sample figures" tag |
| Home page text (how it works, features, FAQ) | `frontend/src/pages/Landing.jsx` (styles in `src/styles-landing.css`) |

The same 3D twin is used on the home page, the owner's dashboard and the technician's user page. It takes the two tank levels (in percent), the motor state and the low / full / minimum thresholds. A level of -1 means "sensor error" and shows a red sensor light. Everything is drawn in code, so nothing is downloaded when the page opens. On small phones the shadows are switched off to keep it smooth.

To change the logo, replace the files in `frontend/public/brand/` and `frontend/public/icons/` (keep the names), add a line to `frontend/release-notes.json`, and rebuild.

## 13. Admin (running the whole service)

The Admin login sees and manages everything the other four logins do. It logs in at **/admin/login** and is never offered on the home page.

**Making the first admin** (in `webapp\backend`, with the same `.env` as the server):
```bat
python create_admin.py you@yourcompany.com "Your Name"
```
It asks for the password (8 characters or more; only its hash is stored). Or set `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` in `.env`: the server makes that admin on start-up when there is none yet. More admins are made in the app (People → Create account → Admin). The demo data (`seed_demo.py`) adds `admin.demo@example.com`.

| Page | What it is for |
|---|---|
| Dashboard | Sites, controllers online, open requests, alerts, firmware up to date, time to solve; **Needs attention** (offline controllers, escalated or long-waiting requests, critical alerts, services due, failed alert messages, stuck or failed updates); trends |
| People | Every account of every role: search, filter, export CSV. One person: edit, reset password, change role (between staff roles), change an owner's technician, disable / enable, sign out everywhere, delete an owner, and **View as**: their own pages in a new tab, read-only |
| Roles and access | What each login can do (also the admin's Help) |
| Devices, Sites map, Hardware stock | Every controller and sensor with status, firmware and owner; hand a device to another technician; boards in stock and installed ones that went quiet |
| Requests, Alerts | Every request with how long it waited (hand it over, reply, close); every alert and whether the email / SMS reached the owner, plus a test message |
| Firmware, Reports | Versions in the field against the current one, failed or stuck updates; month-by-month and per-technician figures with estimated water and electricity, CSV export |
| Audit log | Who changed what and when, for every login, and every login attempt (failed ones too). Kept about 13 months. No passwords or keys are ever recorded |
| System health | Server, database, data coming in, MQTT, email / SMS, disk; **Back up now** (SQLite: a safe copy in `backend\backups\`, newest 10 kept, downloadable) |
| Settings | The three home page figures (installations can count by themselves), the pump size used for the estimates, the **contact details** in the home page footer, and **announcements** shown at the top of the pages of the logins you choose |
| Control room, Enquiries | A full-screen view for an office TV (see section 14); questions sent from the home page footer |

Safety: only admins can see or change an admin account; the last active admin can't be disabled or demoted; an admin can't disable their own account; "View as" can't change anything (the server refuses every change) and ends after 30 minutes or when the admin logs out; changing a role, resetting a password or disabling an account ends that person's logins at once.

## 14. Smart features (0.7.0)

### Tank forecast, pump health and smart fill
Worked out from the readings the controllers already send (no extra hardware), in `backend/app/smart.py`:

* **Coming up** (owner dashboard, technician's site page): "Lasts about 9 h. The motor will start by itself around 10:28 pm", "Full in about 12 min", or, when the motor can't start (ground tank low, auto paused, a fault), "Runs out around 9 pm". It learns how the home uses water at each hour of the day from the last two weeks with the motor off, and says how sure it is.
* **Pump health** (owner Analytics, technician's site page, control room): how fast the pump fills the tank now compared with when it was new or last serviced, as a score out of 100 with a week-by-week chart. Below 70 the owner and the technician get a "Pump getting slow" alert.
* **Smart fill** (owner, firmware 0.3.9+, off by default): fills the tank before the busiest hour of the day when it would run low during it; at most once a day.

### Control room (Admin → Control room)
A full-screen page for a TV in the office: every site on a dark map (green, amber, red; a pulsing ring where a motor runs now), today's water and electricity, active alerts, the sites that need a look soon (slow pumps, tanks running out, long offline) and a live feed. Refreshes every 10 seconds. **Full screen** hides the browser.

### QR stickers
Admin → Devices → **QR stickers** (also on the Developer's Devices page and each installation record) prints a sheet of stickers, three across on A4. Scanning one opens `/d/<device ID>`: owners go to their dashboard, staff to the site, the admin and developer to the device list; someone not logged in is asked to log in and comes back. Set **`PUBLIC_URL`** in `.env` to the app's internet address before printing stickers for customers (otherwise the codes point at this computer).

### Two-step login
Profile → **Two-step login** (any login; recommended for admins and developers): after the password, a 6-digit code from Google Authenticator, Microsoft Authenticator or Authy. Turning it on shows a QR code, then 8 one-time recovery codes. If someone loses their phone, the admin turns theirs off on their People page.

### Step-by-step firmware updates (Developer → Devices, Admin → Firmware)
Safer than updating every controller at once: a small first group (10 % by default) gets the new version, it is watched for a while (30 min by default), then everyone else is updated. If anyone in the first group fails to install, goes back to the old version by itself, goes offline or raises a motor fault, the update stops and the first group gets its old version back (when that version is in the firmware library). Controllers that are offline or running their motor wait and are tried every minute for a day.

### AI helper ("Ask AI" in the top bar)
Any login can ask about one of its sites in plain words ("Why didn't the motor start yesterday?"). The server answers from that site's records (status, motor history, the controller's event log, alerts, usage, forecast, pump health) with Claude, Anthropic's AI model (`claude-opus-5-5` through the official `anthropic` package). It is **off until you add a key** in `.env`:
```
ANTHROPIC_API_KEY=<your key from console.anthropic.com>
ASSISTANT_DAILY_LIMIT=40        # questions per login per day
ASSISTANT_EFFORT=medium         # low is faster and cheaper
```
When it is on, the question and a summary of that site's data are sent to Anthropic (no names, emails or phone numbers); the Privacy Policy says so. Each answer costs a little (billed by Anthropic).

### Energy meter and flow meter (controller firmware 0.3.14+)
Optional parts, off until the technician turns them on (USB `SET METER ON`, or the site page → **Energy and flow meters**): a PZEM-004T meter gives the mains voltage, motor current and real units used, keeps the motor off on low or high voltage, and stops it on overload or a dry run; a pulse flow meter gives the litres actually pumped. Wiring, parts and settings: `hardware/extra-sensors.md`. To put 0.3.14 on controllers, upload `motor_controller/motor_controller.ino` in Developer → Firmware library and send it with a step-by-step update.

### Home page footer, policies and enquiries
The home page ends with the policies (**/privacy**, **/terms**, **/cookies**, plain-language drafts in `frontend/src/policies.js`: have them checked before customers rely on them), the company's contact details and a question form. The admin fills in the phone number, WhatsApp, email, address and hours in **Settings → Contact details** (nothing shows until then). Questions land in **Admin → Enquiries** (and on the dashboard's Needs attention), and are emailed to the contact address when email is set up. A floating **Ask us** button on the home page leads to the form.

## If something fails

| Message | Fix |
|---|---|
| `Too many wrong tries. Try again in N minutes.` | Wait, or restart the backend (the count is kept in memory). To allow more tries, raise `LOGIN_MAX_FAILURES` in `backend\.env`. |
| `connection refused` on port 5432 | PostgreSQL service not running (Windows: Services → postgresql → Start) |
| `password authentication failed for user "wlc"` | Re-run step 2, or fix `DATABASE_URL` in `backend\.env` |
| Login page says `Failed to fetch` | Backend not running, or `VITE_API_URL` in `frontend\.env` is wrong |
| Anything else | Copy the full error text and send it to Claude |
