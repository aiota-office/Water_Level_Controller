/*
  motor_controller.ino  -  Water Level Controller : Motor Controller Node  (v0.3.14)

  Board   : ESP32 Dev Module (ESP32-WROOM-32E)
  Parts   : SX1278 LoRa 433 MHz (Ra-02) + 433 MHz antenna, 2 relays
  Library : "LoRa" by Sandeep Mistry  (Arduino IDE -> Library Manager)
            "PubSubClient" by Nick O'Leary  (MQTT)
            WiFi, Preferences and time come with the ESP32 board package.

  What it does
    - Receives water levels from its linked sensor nodes over LoRa and replies with an ACK
      (the ACK asks sensors to report every 10 s while the motor runs, 30 s otherwise)
    - Runs the motor on Relay 1, fully on its own - no Wi-Fi needed:
        ON  when overhead tank < low level AND ground tank > its minimum
        OFF when overhead tank >= high level, ground tank <= minimum, a sensor reports an error (0.3.13+:
            the ground sensor too, not only the overhead one), a sensor goes
            silent (6 min while the motor runs - counted from the start at the earliest - 11 min otherwise),
            overflow, or the max run time is reached (fault)
    - Dry-run stop (0.3.6+): if the overhead tank doesn't rise by 2 % within SET NORISE minutes while the
      motor runs (pump running dry, no water at the source, pipe blocked), it stops with a fault
    - Watches its own LoRa radio: a supply dip (Wi-Fi transmit bursts) can reset the SX1278 so it hears
      nothing; the controller notices (radio settings gone, or every sensor silent) and restarts the radio.
      Minimum OFF time between starts (also applied after power-up).
    - Manual ON / OFF and ON-OFF schedules (schedules need the time from Wi-Fi)
    - Connects to Wi-Fi: gets the time, and reports to the web app every 30 s over MQTT:
        publishes   wlc/<device ID>/telemetry   status JSON with its device ID and server key
        subscribes  wlc/<device ID>/cmd         commands from the web app (they arrive at once);
                                                results go back in the next report, 1.5 s later
      Set it with:  SET MQTT <broker host[:port]>   and   SET KEY <server key>
                    SET MQTTUSER <name>  SET MQTTPASS <password>   if the broker asks for a login
                    SET MQTTID <client id>  SET MQTTBASE <topic base>   if the broker gives each device
                    its own client ID and topics, e.g. devices/dev_1234 -> devices/dev_1234/telemetry
      Port 8883 uses TLS (the broker's certificate is not checked).
      Without SET MQTT it falls back to HTTP: SET SERVER http://192.168.1.7:8000
      (POST <server>/api/device/report; commands come back in the reply).
    - Keeps an event log (motor ON/OFF, faults, Wi-Fi lost, restarts ...) in flash, with the time of each
      event, and sends what the web app hasn't seen yet with its reports - so nothing that happened while
      it was offline is lost (0.3.6+). Type LOG to see it.
    - Firmware update over Wi-Fi (0.3.2+): the web app sends  OTA <url> <md5>  and the controller downloads
      the new firmware into its spare app slot, checks it and restarts (refused while the motor runs).
      The new version must reach the web app within 10 minutes, or the controller goes back to the old one.
    - Shows its details on the Serial Monitor at 115200 baud (type INFO)
    - Technician sets everything over USB with text commands (type HELP).
      Settings are saved in flash and survive power cuts.

  Wiring (ESP32 GPIO)
    LoRa   SCK 18 | MISO 19 | MOSI 23 | NSS 5 | RST 27 | DIO0 26 | 3.3 V | GND
    Relay 1 (motor): Songle SRD-05VDC-SL-C module  IN -> GPIO 4 | VCC -> 5 V (VIN) | GND -> GND
    Relay 2 17 (spare, or STOP for a starter kit)      Status LED 2 (on-board)
    Energy meter PZEM-004T v3.0 (optional): its TX -> GPIO 16, its RX -> GPIO 25, 5V -> 3.3 V, GND -> GND
                    (feeding its TTL side from 3.3 V keeps its TX at 3.3 V for the ESP32). Its mains side and the
                    current clamp around the motor's live wire must be wired by an electrician.
    Flow meter (optional): signal -> GPIO 33 (through a 10k/20k divider if the sensor runs on 5 V), VCC, GND

  How the motor is switched  (SET MOTORTYPE, saved in flash)
    DIRECT     small motor (up to 1 HP, single phase): Relay 1 NO in the motor's live wire, with a
               fuse or MCB. Relay 1 stays ON while the motor runs.
    CONTACTOR  bigger motor: Relay 1 NO switches the contactor's coil, the contactor switches the
               motor. Relay 1 stays ON while the motor runs. Keep the overload relay in the coil line.
    STARTER    starter kit with START / STOP push buttons (DOL or star-delta):
               Relay 1 NO wired across the START button   -> pulsed to start (like pressing START)
               Relay 2 NC wired in series with the STOP button -> pulsed to stop (like pressing STOP)
               Pulse length: SET PULSE <ms> (default 1000). The starter holds itself on.
               At power-up a STOP pulse is sent, so the controller and starter agree the motor is OFF.
    Never power the LoRa module without its antenna.
    Bench test with a lamp in place of the motor first.

  LoRa packets (must match sensor_node.ino)
    from sensor : L,<networkId>,<sensorId>,<motorCtrlId>,<type G/O>,<seq>,<level x10>,<distance mm>,<flags>
                  [,<battery mV, -1 = not measured>,<RSSI of our last ACK at the sensor>]   (sensor 0.2.0+)
    ACK back    : A,<networkId>,<sensorId>,<seq>,<interval s (sensors before 0.3.0)>,<interval ms (0.3.0+)>

  Optional extra sensors (0.3.14+), both OFF until turned on with SET (nothing changes for boards without them):
    - Energy meter PZEM-004T v3.0 (100 A, with its current clamp): mains voltage, motor current, power, units (kWh).
        SET METER ON|OFF              read the meter
        SET VMIN <V> | 0              don't start / stop the motor when the mains voltage is below this (e.g. 180)
        SET VMAX <V> | 0              ... or above this (e.g. 260). Starts again after 30 s back in range.
        SET AMAX <A> | 0              overload: fault when the motor draws more than this for 3 s
        SET DRYAMPS <A> | 0           dry run: fault when a running motor draws less than this for 20 s (a pump without
                                      water draws less current); set it a little below the normal running current
      The web app shows real electricity use instead of an estimate.
    - Flow meter (hall-effect pulse sensor, e.g. YF-S201 / YF-DN25 / YF-DN40 on the delivery pipe): litres pumped.
        SET FLOW ON|OFF               count its pulses
        SET FLOWK <pulses per litre>  from the sensor's datasheet (YF-S201: 450)

  Watchdog (0.3.12+): if the program ever stops running, the controller restarts by itself within 15 s, with both
    relays OFF (so a freeze can never leave the motor running). The restart is logged as "watchdog".
    USB command TEST WDT (motor OFF only) freezes it on purpose to prove this.
*/

#include <SPI.h>
#include <LoRa.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <HTTPUpdate.h>
#include <esp_ota_ops.h>
#include <esp_task_wdt.h>
#include <Preferences.h>
#include <time.h>

// Declared here, before Arduino's generated prototypes, so they keep its C linkage (see otaCheckTrial)
extern "C" bool verifyRollbackLater();

// ---------- Filled in by the Developer login. Leave "" to use the chip MAC ----------
#define DEVICE_ID   ""
#define FW_VERSION  "0.3.14"

// ---------- MQTT (must match MQTT_TOPIC_PREFIX in the web app's .env) ----------
#define MQTT_PREFIX "wlc"
#define MQTT_BUFFER 4096          // biggest MQTT packet (a full status report)

// ---------- Pins ----------
#define LORA_SCK    18
#define LORA_MISO   19
#define LORA_MOSI   23
#define LORA_NSS     5
#define LORA_RST    27
#define LORA_DIO0   26
#define RELAY1_PIN   4       // motor (Songle SRD-05VDC-SL-C module, IN pin)
#define RELAY2_PIN  17       // spare; STOP button in STARTER mode
#define LED_PIN      2
#define METER_RX    16       // PZEM-004T TX -> ESP32 (optional energy meter, 0.3.14+)
#define METER_TX    25       // ESP32 -> PZEM-004T RX
#define FLOW_PIN    33       // flow meter pulses (optional)

// Check your relay module: does the relay click when IN is HIGH (1) or LOW (0)?
// High-trigger module -> 1.  Low-trigger module (most opto modules) -> 0.
// In LOW-trigger mode the pin is released (input) for OFF, so a 3.3 V ESP32
// pin can switch a 5 V module cleanly.
#define RELAY_ACTIVE_HIGH 1

// ---------- LoRa settings (must match the sensor nodes) ----------
#define LORA_FREQ    433E6
#define LORA_SF      9
#define LORA_BW      125E3
#define LORA_CR      5
#define LORA_TX_DBM  10
#define LORA_SYNC    0x12

// ---------- Limits and timing ----------
const uint8_t  MAX_SENSORS        = 8;
const uint8_t  MAX_SCHED          = 4;
// A steady sensor only sends on a 1 % change or every 5 min (heartbeat), so idle = 2 heartbeats + 1 min.
// While the motor runs: one heartbeat + 1 min, counted from the motor start at the earliest (0.2.2 used 3 min
// from the last packet, so a start right after a quiet spell stopped at once with "sensor offline").
const uint32_t SENSOR_TIMEOUT_MS  = 11UL * 60UL * 1000UL;  // motor OFF: no packet for 11 min = offline
const uint32_t SENSOR_TIMEOUT_RUN_MS = 6UL * 60UL * 1000UL; // motor ON: no packet for 6 min = offline
const uint32_t LORA_CHECK_MS      = 5UL * 1000UL;           // radio health check
const uint32_t LORA_SILENT_MS     = 12UL * 60UL * 1000UL;   // linked sensors but nothing heard: restart radio
const uint32_t MANUAL_TIMEOUT_MS  = 20UL * 60UL * 1000UL;  // manual ON runs at most 20 min
const uint32_t MANUAL_PAUSE_MS    = 60UL * 60UL * 1000UL;  // manual OFF pauses auto for 60 min
const uint32_t FAULT_RETRY_MS     = 30UL * 60UL * 1000UL;  // fault clears itself after 30 min
const uint32_t WIFI_RETRY_MS      = 30UL * 1000UL;
const float    GROUND_HYST_PCT    = 5.0f;                   // ground must rise 5 % above minimum to restart
const uint8_t  FLAG_OVERFLOW      = 0x02;
const char*    TZ_INDIA           = "IST-5:30";
const uint32_t REPORT_EVERY_MS    = 30UL * 1000UL;          // status to the web app
const uint32_t SENSOR_SAMPLE_MS   = 1500;                   // sensors measure this often (sent to them in every ACK)
const uint32_t LIVE_REPORT_GAP_MS = 1500;                   // while someone watches: a changed level is reported within this
const uint8_t  MAX_ACKS           = 8;
const uint32_t WDT_TIMEOUT_MS     = 15000;                  // watchdog: restart if loop() hasn't run for 15 s
const float    NORISE_PCT         = 2.0f;                   // dry-run stop: the overhead tank must rise this much
                                                            // within cfg.noRiseMin minutes while the motor runs

// ---------- Data ----------
struct SensorSlot {
  String   id;
  char     type;          // 'O' overhead, 'G' ground, 'X' other (shown in the web app only, never used for the motor)
  float    level;         // %, -1 = unknown / sensor error
  long     distanceMm;
  uint8_t  flags;
  int      rssi;
  float    snr;           // signal-to-noise of its last packet (dB)
  int      battMv;        // sensor battery (mV), -1 = not measured
  int      downRssi;      // how well the sensor hears our ACKs (dBm), 0 = unknown
  uint32_t lastSeen;
  uint16_t lastSeq;
  bool     seen;
};

struct Schedule { uint16_t onMin, offMin; };   // minutes after midnight

struct Config {
  String   userId, ownerEmail, ssid, pass;
  String   ssid2, pass2;                  // a second Wi-Fi network (e.g. the new one after the router changed); joined when the first isn't there
  String   server, key;                   // web app address (HTTP fallback) and this controller's server key
  String   mqttHost, mqttUser, mqttPass;  // MQTT broker "host" or "host:port", and its login if it needs one
  String   mqttId, mqttBase;              // client ID and topic base the broker gave this device ("" = defaults)
  uint16_t networkId;
  float    ohLow, ohHigh, gndMin;
  uint16_t maxRunMin, minOffMin;
  uint16_t noRiseMin;                     // dry-run stop after this many minutes without a rise (0 = off)
  uint8_t  motorType;                     // MOTOR_DIRECT / MOTOR_CONTACTOR / MOTOR_STARTER
  uint16_t pulseMs;                       // STARTER: how long START / STOP are "pressed"
  bool     meterOn;                       // PZEM-004T energy meter fitted (0.3.14+)
  float    vMin, vMax;                    // mains voltage window for the motor (0 = no limit)
  float    aMax, dryAmps;                 // overload / dry-run current limits (0 = off)
  bool     flowOn;                        // pulse flow meter fitted
  float    flowK;                         // its pulses per litre
} cfg;

#define MOTOR_DIRECT    0
#define MOTOR_CONTACTOR 1
#define MOTOR_STARTER   2

enum RunReason : uint8_t { R_NONE, R_AUTO, R_MANUAL, R_SCHEDULE };

SensorSlot sensors[MAX_SENSORS]; uint8_t sensorCount = 0;
Schedule   scheds[MAX_SCHED];    uint8_t schedCount  = 0;

Preferences prefs;
String deviceId;

bool      loraOk = false;
uint32_t  loraLastPacketAt = 0, loraLastCheck = 0;   // any LoRa packet heard (any home), health check
uint16_t  loraRestarts = 0;
bool      motorOn = false;
RunReason runReason = R_NONE;
RunReason pending = R_NONE;               // start asked by manual or schedule
uint32_t  motorStartAt = 0, lastStopAt = 0, manualUntil = 0, autoPausedUntil = 0;
bool      fillMode = false;                      // MOTOR FILL: a manual run that goes on until the tank is full (up to the longest-run limit)
bool      autoPaused = false;
bool      faulted = false;
String    faultText;
uint32_t  faultAt = 0;
String    lastEvent = "power up";
int       lastSchedMinute = -1;
uint32_t  lastWifiTry = 0, lastControl = 0, lastSchedCheck = 0;
uint8_t   wifiSlot = 0;                          // which network the last Wi-Fi attempt used: 0 = the first, 1 = the second
uint32_t  wifiRestartAt = 0;                     // SET SSID / SET PASS: restart Wi-Fi a moment later, once
uint32_t  lastCmdId = 0;                         // newest web app command taken (saved in flash): never run twice
bool      groundLowLatch = false;
float     riseBase = -1;                         // dry-run stop: overhead level the next rise is measured from
uint32_t  riseBaseAt = 0;
String    serialLine;

// Web app link
struct Ack { uint32_t id; bool ok; String result; };
Ack       acks[MAX_ACKS]; uint8_t ackCount = 0;
uint32_t  lastReport = 0, nextReportIn = 5000;
uint32_t  reportEveryMs = REPORT_EVERY_MS;       // the server can ask for faster reports (owner watching live)
uint32_t  fastUntil = 0;                         // while fast: sensors are asked to report every 10 s too
int       lastHttpCode = 0;                      // 200 OK, 401 wrong key, other = failed (also used for MQTT)
uint32_t  lastReportOkAt = 0;

// MQTT link (used instead of HTTP when SET MQTT is set)
// A connection attempt can block for several seconds (motor control waits meanwhile), so retry only as
// often as the HTTP link did
const uint32_t   MQTT_RETRY_MS = 30UL * 1000UL;
WiFiClient       mqttPlain;
WiFiClientSecure mqttSecure;
PubSubClient     mqtt;
String    mqttHostBuf;                           // PubSubClient keeps a pointer to the host name
String    mqttInbox;                             // last message from the web app, handled outside the callback
uint32_t  lastMqttTry = 0;
uint8_t   mqttFails = 0;                         // failed broker connects in a row: 0 -> retry after 2 s, then 5, 10, 30 s
int       lastMqttState = 0;
bool      mqttWasUp = false;
uint8_t   acksSent = 0;                          // how many acks went out in the last MQTT report

// Firmware update over Wi-Fi: a new version first runs "on trial" and must reach the web app in time
const uint32_t OTA_TRIAL_MS = 10UL * 60UL * 1000UL;
bool      otaTrial = false;                      // running a just-updated firmware that isn't confirmed yet
uint32_t  otaTrialUntil = 0;
String    otaSlot = "?";                         // app slot this firmware runs from (app0 / app1)
String    otaBootState = "?";                    // that slot's state when it booted (pending_verify = on trial)
uint32_t  otaConfirmedAt = 0;                    // when this boot's trial ended well (0 = no trial / not yet)
const char* otaPhase = "";                       // "downloading" while an update downloads (told to the web app)

// Event log (0.3.6+): kept in flash, sent to the web app until it confirms them (events_ok in its reply)
const uint8_t EVLOG_MAX = 30;
const uint8_t EVLOG_PER_REPORT = 6;
struct EvItem { uint32_t n; uint32_t t; uint32_t up; uint16_t boot; char text[74]; };   // t = Unix time, 0 = unknown
EvItem    evlog[EVLOG_MAX]; uint8_t evCount = 0;
uint32_t  evNext = 1, evAcked = 0, evSavedAt = 0;
uint16_t  bootNo = 0;
bool      evDirty = false, evReady = false;

// Command replies go to the Serial Monitor; for commands from the web app they are also captured
class ReplyTee : public Print {
 public:
  bool capture = false;
  String text;
  size_t write(uint8_t c) override {
    Serial.write(c);
    if (capture && c != '\r' && text.length() < 190) text += (char)c;
    return 1;
  }
} out;

// =====================================================================
//  Helpers
// =====================================================================
String macDeviceId() {
  uint64_t mac = ESP.getEfuseMac();
  char buf[16];
  snprintf(buf, sizeof(buf), "MC-%02X%02X%02X",
           (uint8_t)(mac >> 24), (uint8_t)(mac >> 32), (uint8_t)(mac >> 40));
  return String(buf);
}

const char* reasonName(RunReason r) {
  return r == R_AUTO ? "AUTO" : r == R_MANUAL ? "MANUAL" : r == R_SCHEDULE ? "SCHEDULE" : "-";
}

const char* typeName(char t) { return t == 'O' ? "OVERHEAD" : t == 'G' ? "GROUND" : t == 'X' ? "OTHER" : "?"; }
// Kept below the type declarations: Arduino adds function prototypes just before the first function
const char* motorTypeName(uint8_t t) { return t == MOTOR_STARTER ? "STARTER" : t == MOTOR_CONTACTOR ? "CONTACTOR" : "DIRECT"; }

int splitCsv(const String& s, String out[], int maxParts) {
  int count = 0, start = 0;
  while (count < maxParts) {
    int comma = s.indexOf(',', start);
    if (comma < 0) { out[count++] = s.substring(start); break; }
    out[count++] = s.substring(start, comma);
    start = comma + 1;
  }
  return count;
}

bool timeValid(struct tm& t) { return getLocalTime(&t, 10); }

String clockText() {
  struct tm t;
  char buf[24];
  if (timeValid(t)) { strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M:%S", &t); return String(buf); }
  snprintf(buf, sizeof(buf), "uptime %lus", (unsigned long)(millis() / 1000UL));
  return String(buf);
}

String hhmm(uint16_t m) {
  char buf[8]; snprintf(buf, sizeof(buf), "%02u:%02u", m / 60, m % 60); return String(buf);
}

int parseHHMM(const String& s) {             // "06:30" -> 390, -1 if bad
  int c = s.indexOf(':');
  if (c < 1) return -1;
  int h = s.substring(0, c).toInt(), m = s.substring(c + 1).toInt();
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

uint32_t unixNow() {                                 // 0 until Wi-Fi gave the time
  time_t t = time(nullptr);
  return t > 1600000000 ? (uint32_t)t : 0;
}

void evSave() {
  if (!evReady) return;
  prefs.begin("evlog", false);
  prefs.putBytes("items", evlog, sizeof(EvItem) * evCount);
  prefs.putUInt("next", evNext);
  prefs.putUInt("acked", evAcked);
  prefs.end();
  evDirty = false; evSavedAt = millis() | 1;
}

void evLoad() {                                      // its own flash area: RESET YES keeps the log
  prefs.begin("evlog", false);
  size_t len = prefs.getBytesLength("items");
  evCount = 0;
  if (len && len % sizeof(EvItem) == 0 && len <= sizeof(evlog)) {
    prefs.getBytes("items", evlog, len);
    evCount = len / sizeof(EvItem);
  }
  evNext  = prefs.getUInt("next", 1);
  evAcked = prefs.getUInt("acked", 0);
  bootNo  = prefs.getUShort("boot", 0) + 1;
  prefs.putUShort("boot", bootNo);
  prefs.end();
  evReady = true;
}

void evAdd(const String& text) {
  if (!evReady) return;
  if (evCount == EVLOG_MAX) {                        // full: drop the oldest
    memmove(evlog, evlog + 1, sizeof(EvItem) * (EVLOG_MAX - 1));
    evCount--;
  }
  EvItem& e = evlog[evCount++];
  e.n = evNext++; e.t = unixNow(); e.up = millis() / 1000UL; e.boot = bootNo;
  strncpy(e.text, text.c_str(), sizeof(e.text) - 1); e.text[sizeof(e.text) - 1] = 0;
  evDirty = true;
}

// Unix time of an event: logged before Wi-Fi gave the time, but in this boot -> work it out now
uint32_t evTime(const EvItem& e) {
  if (e.t) return e.t;
  uint32_t now = unixNow();
  if (!now || e.boot != bootNo) return 0;
  return now - (millis() / 1000UL - e.up);
}

// Saved at most every 30 s (flash wear); planned restarts save first
void evTick() { if (evDirty && millis() - evSavedAt > 30000UL) evSave(); }

void printLog() {
  Serial.printf("Event log (%u kept, web app has up to #%lu):\n", evCount, (unsigned long)evAcked);
  for (uint8_t i = 0; i < evCount; i++) {
    uint32_t t = evTime(evlog[i]);
    char when[24];
    if (t) { time_t tt = t; struct tm lt; localtime_r(&tt, &lt); strftime(when, sizeof(when), "%Y-%m-%d %H:%M:%S", &lt); }
    else snprintf(when, sizeof(when), "boot %u +%lus", evlog[i].boot, (unsigned long)evlog[i].up);
    Serial.printf("  #%-4lu %s  %s\n", (unsigned long)evlog[i].n, when, evlog[i].text);
  }
}

void logEvent(const String& text) {
  lastEvent = text;
  Serial.printf("[%s] %s\n", clockText().c_str(), text.c_str());
  evAdd(text);
}

int findSensor(const String& id) {
  for (uint8_t i = 0; i < sensorCount; i++) if (sensors[i].id == id) return i;
  return -1;
}

int firstOfType(char t) {
  for (uint8_t i = 0; i < sensorCount; i++) if (sensors[i].type == t) return i;
  return -1;
}

bool sensorOnline(int i) {
  if (i < 0 || !sensors[i].seen) return false;
  uint32_t now = millis(), quiet = now - sensors[i].lastSeen;
  if (!motorOn) return quiet < SENSOR_TIMEOUT_MS;
  return quiet < SENSOR_TIMEOUT_RUN_MS || now - motorStartAt < SENSOR_TIMEOUT_RUN_MS;   // fresh start: give it time
}

bool isConfigured() { return cfg.userId.length() && firstOfType('O') >= 0; }

void relayWrite(uint8_t pin, bool on) {
#if RELAY_ACTIVE_HIGH
  pinMode(pin, OUTPUT);
  digitalWrite(pin, on ? HIGH : LOW);
#else
  if (on) { pinMode(pin, OUTPUT); digitalWrite(pin, LOW); }
  else    { pinMode(pin, INPUT); }          // released: the module's pull-up keeps it OFF
#endif
}

// =====================================================================
//  Configuration in flash
// =====================================================================
void loadConfig() {
  prefs.begin("motor", true);
  cfg.userId     = prefs.getString("user", "");
  cfg.ownerEmail = prefs.getString("email", "");
  cfg.ssid       = prefs.getString("ssid", "");
  cfg.pass       = prefs.getString("pass", "");
  cfg.server     = prefs.getString("server", "");
  cfg.key        = prefs.getString("key", "");
  cfg.mqttHost   = prefs.getString("mqtt", "");
  cfg.mqttUser   = prefs.getString("mqttu", "");
  cfg.mqttPass   = prefs.getString("mqttp", "");
  cfg.mqttId     = prefs.getString("mqttid", "");
  cfg.mqttBase   = prefs.getString("mqttb", "");
  cfg.networkId  = prefs.getUShort("net", 1);
  cfg.ohLow      = prefs.getFloat("low", 25);
  cfg.ohHigh     = prefs.getFloat("high", 95);
  cfg.gndMin     = prefs.getFloat("gmin", 15);
  cfg.maxRunMin  = prefs.getUShort("maxrun", 90);
  cfg.minOffMin  = prefs.getUShort("minoff", 3);
  cfg.noRiseMin  = prefs.getUShort("norise", 10);
  cfg.ssid2      = prefs.getString("ssid2", "");
  cfg.pass2      = prefs.getString("pass2", "");
  cfg.motorType  = prefs.getUChar("mtype", MOTOR_DIRECT);
  cfg.pulseMs    = prefs.getUShort("pulse", 1000);
  cfg.meterOn    = prefs.getBool("meter", false);
  cfg.vMin       = prefs.getFloat("vmin", 0);
  cfg.vMax       = prefs.getFloat("vmax", 0);
  cfg.aMax       = prefs.getFloat("amax", 0);
  cfg.dryAmps    = prefs.getFloat("dryamps", 0);
  cfg.flowOn     = prefs.getBool("flow", false);
  cfg.flowK      = prefs.getFloat("flowk", 450);
  lastCmdId      = prefs.getUInt("lastcmd", 0);
  String s  = prefs.getString("sensors", "");   // "SN-A1B2C3:O;SN-D4E5F6:G"
  String sc = prefs.getString("sched", "");     // "360-390;1080-1110"
  prefs.end();

  sensorCount = 0;
  int start = 0;
  while (start < (int)s.length() && sensorCount < MAX_SENSORS) {
    int semi = s.indexOf(';', start); if (semi < 0) semi = s.length();
    String item = s.substring(start, semi);
    int colon = item.indexOf(':');
    if (colon > 0) {
      SensorSlot& x = sensors[sensorCount++];
      x.id = item.substring(0, colon); x.type = item.substring(colon + 1).c_str()[0];
      x.level = -1; x.distanceMm = 0; x.flags = 0; x.rssi = 0; x.snr = 0; x.battMv = -1; x.downRssi = 0;
      x.lastSeen = 0; x.lastSeq = 0; x.seen = false;
    }
    start = semi + 1;
  }

  schedCount = 0;
  start = 0;
  while (start < (int)sc.length() && schedCount < MAX_SCHED) {
    int semi = sc.indexOf(';', start); if (semi < 0) semi = sc.length();
    String item = sc.substring(start, semi);
    int dash = item.indexOf('-');
    if (dash > 0) {
      scheds[schedCount].onMin  = item.substring(0, dash).toInt();
      scheds[schedCount].offMin = item.substring(dash + 1).toInt();
      schedCount++;
    }
    start = semi + 1;
  }
}

void saveConfig() {
  String s, sc;
  for (uint8_t i = 0; i < sensorCount; i++) {
    if (i) s += ';';
    s += sensors[i].id; s += ':'; s += sensors[i].type;
  }
  for (uint8_t i = 0; i < schedCount; i++) {
    if (i) sc += ';';
    sc += String(scheds[i].onMin); sc += '-'; sc += String(scheds[i].offMin);
  }
  prefs.begin("motor", false);
  prefs.putString("user", cfg.userId);
  prefs.putString("email", cfg.ownerEmail);
  prefs.putString("ssid", cfg.ssid);
  prefs.putString("pass", cfg.pass);
  prefs.putString("ssid2", cfg.ssid2);
  prefs.putString("pass2", cfg.pass2);
  prefs.putString("server", cfg.server);
  prefs.putString("key", cfg.key);
  prefs.putString("mqtt", cfg.mqttHost);
  prefs.putString("mqttu", cfg.mqttUser);
  prefs.putString("mqttp", cfg.mqttPass);
  prefs.putString("mqttid", cfg.mqttId);
  prefs.putString("mqttb", cfg.mqttBase);
  prefs.putUShort("net", cfg.networkId);
  prefs.putFloat("low", cfg.ohLow);
  prefs.putFloat("high", cfg.ohHigh);
  prefs.putFloat("gmin", cfg.gndMin);
  prefs.putUShort("maxrun", cfg.maxRunMin);
  prefs.putUShort("minoff", cfg.minOffMin);
  prefs.putUShort("norise", cfg.noRiseMin);
  prefs.putUChar("mtype", cfg.motorType);
  prefs.putUShort("pulse", cfg.pulseMs);
  prefs.putBool("meter", cfg.meterOn);
  prefs.putFloat("vmin", cfg.vMin);
  prefs.putFloat("vmax", cfg.vMax);
  prefs.putFloat("amax", cfg.aMax);
  prefs.putFloat("dryamps", cfg.dryAmps);
  prefs.putBool("flow", cfg.flowOn);
  prefs.putFloat("flowk", cfg.flowK);
  prefs.putString("sensors", s);
  prefs.putString("sched", sc);
  prefs.end();
}

void clearConfig() {
  prefs.begin("motor", false); prefs.clear(); prefs.end();
  loadConfig();
}

// =====================================================================
//  Wi-Fi + time
// =====================================================================
void startWifi() {
  WiFi.disconnect();
  if (!cfg.ssid.length()) return;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);                              // the radio stays awake: power-saving naps make MQTT drop and answer late
  WiFi.setAutoReconnect(true);
  wifiSlot = 0;
  WiFi.begin(cfg.ssid.c_str(), cfg.pass.c_str());
  lastWifiTry = millis();
}

void handleWifi() {
  static bool wasConnected = false;
  bool now = WiFi.status() == WL_CONNECTED;
  if (now && !wasConnected) {
    logEvent("Wi-Fi connected, IP " + WiFi.localIP().toString());
    configTzTime(TZ_INDIA, "pool.ntp.org", "time.google.com");
    if (wifiSlot == 1 && cfg.ssid2.length()) {       // joined the second network: it is the one that works now, so it becomes the first
      String s = cfg.ssid, p = cfg.pass;
      cfg.ssid = cfg.ssid2; cfg.pass = cfg.pass2; cfg.ssid2 = s; cfg.pass2 = p;
      wifiSlot = 0;
      saveConfig();
      logEvent("Wi-Fi: now using " + cfg.ssid + " (kept " + (cfg.ssid2.length() ? cfg.ssid2 : String("no other")) + " as the spare)");
    }
  }
  if (!now && wasConnected) logEvent("Wi-Fi lost - motor control continues offline");
  wasConnected = now;
  if (!now && cfg.ssid.length() && millis() - lastWifiTry > WIFI_RETRY_MS) {
    // With a second network saved, take turns: the first is tried for a while, then the second, and so on
    if (cfg.ssid2.length()) wifiSlot ^= 1; else wifiSlot = 0;
    if (wifiSlot == 1) WiFi.begin(cfg.ssid2.c_str(), cfg.pass2.c_str());
    else               WiFi.begin(cfg.ssid.c_str(), cfg.pass.c_str());
    lastWifiTry = millis();
  }
}

// =====================================================================
//  LoRa
// =====================================================================
bool initLoRa() {
  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_NSS);
  LoRa.setPins(LORA_NSS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ)) return false;
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(LORA_CR);
  LoRa.setTxPower(LORA_TX_DBM);
  LoRa.setSyncWord(LORA_SYNC);
  LoRa.enableCrc();
  return true;
}

void sendAck(const String& sensorId, uint16_t seq) {
  char pkt[72];
  bool fast = motorOn || (int32_t)(fastUntil - millis()) > 0;
  // the 5th field is the interval in seconds for sensors before 0.3.0; the 6th, in milliseconds, is what new ones follow
  snprintf(pkt, sizeof(pkt), "A,%u,%s,%u,%u,%lu", cfg.networkId, sensorId.c_str(), seq, fast ? 10 : 30, (unsigned long)SENSOR_SAMPLE_MS);
  delay(20);                                         // let the sensor switch to receive
  LoRa.beginPacket();
  LoRa.print(pkt);
  LoRa.endPacket();
}

// Read one SX1278 register straight over SPI (the LoRa library keeps its own reader private)
uint8_t loraReadReg(uint8_t addr) {
  SPI.beginTransaction(SPISettings(8E6, MSBFIRST, SPI_MODE0));
  digitalWrite(LORA_NSS, LOW);
  SPI.transfer(addr & 0x7F);
  uint8_t v = SPI.transfer(0x00);
  digitalWrite(LORA_NSS, HIGH);
  SPI.endTransaction();
  return v;
}

// The SX1278 resets itself on a supply dip (Wi-Fi transmit bursts on a weak 3.3 V supply): its registers go
// back to defaults (FSK mode, another sync word) and it hears nothing, while everything else keeps working.
// Every 5 s check the settings are still ours; also restart it if every linked sensor has been silent too long.
void checkLoRa() {
  if (millis() - loraLastCheck < LORA_CHECK_MS) return;
  loraLastCheck = millis();
  const char* why = nullptr;
  if (!loraOk) why = "radio not running";
  else {
    uint8_t op = loraReadReg(0x01), sync = loraReadReg(0x39);
    if (!(op & 0x80) || sync != LORA_SYNC) why = "radio settings lost (supply dip?)";
    else if (sensorCount && millis() - loraLastPacketAt > LORA_SILENT_MS) why = "no sensor heard for 12 min";
  }
  if (!why) return;
  LoRa.end();
  loraOk = initLoRa();
  loraRestarts++;
  loraLastPacketAt = millis();                         // give it a fresh 12 min before trying again
  logEvent(String("LoRa radio restarted: ") + why + (loraOk ? "" : " - module not answering, check wiring"));
}

void handleLoRa() {
  int size = LoRa.parsePacket();
  if (size <= 0) return;
  loraLastPacketAt = millis();
  String msg;
  while (LoRa.available()) msg += (char)LoRa.read();
  int rssi = LoRa.packetRssi();

  String p[12];
  int n = splitCsv(msg, p, 12);
  if (n < 9 || p[0] != "L") return;
  if ((uint16_t)p[1].toInt() != cfg.networkId) return;     // another home
  if (p[3] != deviceId) return;                            // sensor belongs to another controller

  int idx = findSensor(p[2]);
  if (idx < 0) {
    Serial.printf("[LoRa] heard unlinked sensor %s (%s, RSSI %d) - link it with: SENSOR ADD %s %s\n",
                  p[2].c_str(), typeName(p[4].c_str()[0]), rssi, p[2].c_str(), typeName(p[4].c_str()[0]));
    return;
  }

  uint16_t seq = (uint16_t)p[5].toInt();
  sendAck(p[2], seq);

  SensorSlot& s = sensors[idx];
  bool duplicate = s.seen && s.lastSeq == seq;
  s.rssi = rssi; s.snr = LoRa.packetSnr(); s.lastSeen = millis(); s.seen = true; s.lastSeq = seq;
  if (n >= 11) { s.battMv = p[9].toInt(); s.downRssi = p[10].toInt(); }   // sensor 0.2.0+
  if (duplicate) return;                                   // retry of a packet we already have

  float  oldLevel = s.level;
  uint8_t oldFlags = s.flags;
  long lv = p[6].toInt();
  s.level = lv < 0 ? -1 : lv / 10.0f;
  s.distanceMm = p[7].toInt();
  s.flags = (uint8_t)p[8].toInt();
  // Someone is watching and the level moved: tell the web app now (at most every 1.5 s) instead of at the next report
  bool watching = motorOn || (int32_t)(fastUntil - millis()) > 0;
  if (watching && cfg.mqttHost.length() && (fabsf(s.level - oldLevel) >= 0.5f || s.flags != oldFlags) && nextReportIn > LIVE_REPORT_GAP_MS)
    nextReportIn = LIVE_REPORT_GAP_MS;
  if (p[4].c_str()[0] != s.type)
    Serial.printf("[LoRa] WARN %s reports type %s but is linked as %s\n",
                  s.id.c_str(), typeName(p[4].c_str()[0]), typeName(s.type));
  Serial.printf("[LoRa] %s %-8s level %5.1f %%  RSSI %d%s\n", s.id.c_str(), typeName(s.type),
                s.level, rssi, (s.flags & FLAG_OVERFLOW) ? "  OVERFLOW" : "");
}

// =====================================================================
//  Motor control (runs fully offline)
// =====================================================================
// STARTER: "press" a button for cfg.pulseMs, like a person would
// =====================================================================
//  Optional energy meter (PZEM-004T v3.0, Modbus RTU at 9600 baud) and flow meter (0.3.14+)
// =====================================================================
HardwareSerial meterPort(2);
bool      meterStarted = false, meterWaiting = false, meterOk = false;
uint32_t  meterAskedAt = 0, meterReadAt = 0;
float     meterV = -1, meterA = -1, meterW = -1, meterHz = -1, meterPf = -1;
double    meterKwh = -1;
uint8_t   meterBuf[25]; uint8_t meterLen = 0;
bool      voltBad = false;                 // mains voltage outside SET VMIN / VMAX (with a 5 s / 30 s settle)
uint32_t  voltOutSince = 0, voltInSince = 0;
uint32_t  overSince = 0, drySince = 0;     // current above AMAX / below DRYAMPS since (0 = not)
const uint32_t METER_EVERY_MS = 2000, METER_STALE_MS = 10000;

volatile uint32_t flowPulses = 0;
uint32_t  flowLastPulses = 0, flowLastAt = 0;
float     flowLpm = 0;
bool      flowStarted = false;
void IRAM_ATTR onFlowPulse() { flowPulses++; }

uint16_t modbusCrc(const uint8_t* b, uint8_t n) {
  uint16_t crc = 0xFFFF;
  for (uint8_t i = 0; i < n; i++) {
    crc ^= b[i];
    for (uint8_t k = 0; k < 8; k++) crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

bool meterFresh() { return cfg.meterOn && meterOk && millis() - meterReadAt < METER_STALE_MS; }

void meterTick() {
  if (!cfg.meterOn) { meterOk = false; return; }
  if (!meterStarted) { meterPort.begin(9600, SERIAL_8N1, METER_RX, METER_TX); meterStarted = true; }
  uint32_t now = millis();
  if (meterWaiting) {
    while (meterPort.available() && meterLen < sizeof(meterBuf)) meterBuf[meterLen++] = meterPort.read();
    if (meterLen >= sizeof(meterBuf)) {            // address, 0x04, 20 data bytes, CRC
      meterWaiting = false;
      uint16_t crc = modbusCrc(meterBuf, 23);
      if (meterBuf[1] == 0x04 && meterBuf[2] == 20 && meterBuf[23] == (crc & 0xFF) && meterBuf[24] == (crc >> 8)) {
        auto reg = [](uint8_t i) -> uint32_t { return ((uint32_t)meterBuf[3 + i * 2] << 8) | meterBuf[4 + i * 2]; };
        meterV   = reg(0) / 10.0f;
        meterA   = (reg(1) | (reg(2) << 16)) / 1000.0f;
        meterW   = (reg(3) | (reg(4) << 16)) / 10.0f;
        meterKwh = (reg(5) | (reg(6) << 16)) / 1000.0;
        meterHz  = reg(7) / 10.0f;
        meterPf  = reg(8) / 100.0f;
        meterOk = true; meterReadAt = now;
      }
    } else if (now - meterAskedAt > 400) {
      meterWaiting = false;                         // no (complete) answer: try again next time
    }
    return;
  }
  if (now - meterAskedAt < METER_EVERY_MS) return;
  while (meterPort.available()) meterPort.read();   // drop anything left over
  uint8_t q[8] = {0xF8, 0x04, 0x00, 0x00, 0x00, 0x0A, 0, 0};   // read the 10 measurement registers
  uint16_t crc = modbusCrc(q, 6); q[6] = crc & 0xFF; q[7] = crc >> 8;
  meterPort.write(q, 8);
  meterAskedAt = now; meterWaiting = true; meterLen = 0;
}

// Mains voltage window: bad after 5 s outside it, good again after 30 s inside (5 V inside the limits)
void voltageTick() {
  uint32_t now = millis();
  if (!meterFresh() || (cfg.vMin <= 0 && cfg.vMax <= 0)) { voltBad = false; voltOutSince = voltInSince = 0; return; }
  bool out = (cfg.vMin > 0 && meterV < cfg.vMin) || (cfg.vMax > 0 && meterV > cfg.vMax);
  bool safelyIn = (cfg.vMin <= 0 || meterV >= cfg.vMin + 5) && (cfg.vMax <= 0 || meterV <= cfg.vMax - 5);
  if (out) { voltInSince = 0; if (!voltOutSince) voltOutSince = now; }
  else     { voltOutSince = 0; if (safelyIn && !voltInSince) voltInSince = now; if (!safelyIn) voltInSince = 0; }
  if (!voltBad && voltOutSince && now - voltOutSince >= 5000UL) {
    voltBad = true; logEvent("mains voltage " + String(meterV, 0) + " V outside " + String(cfg.vMin, 0) + "-" + String(cfg.vMax, 0) + " V");
  } else if (voltBad && voltInSince && now - voltInSince >= 30000UL) {
    voltBad = false; logEvent("mains voltage back to normal (" + String(meterV, 0) + " V)");
  }
}

void flowTick() {
  if (!cfg.flowOn) return;
  if (!flowStarted) { pinMode(FLOW_PIN, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(FLOW_PIN), onFlowPulse, FALLING); flowStarted = true; flowLastAt = millis(); }
  uint32_t now = millis();
  if (now - flowLastAt < 2000) return;
  uint32_t p = flowPulses;
  float k = cfg.flowK > 0 ? cfg.flowK : 450;
  flowLpm = (p - flowLastPulses) / k * 60000.0f / (now - flowLastAt);
  flowLastPulses = p; flowLastAt = now;
}

float flowLitres() { return cfg.flowK > 0 ? flowPulses / cfg.flowK : 0; }

void pulseRelay(uint8_t pin) {
  relayWrite(pin, true);
  delay(cfg.pulseMs);
  relayWrite(pin, false);
}

void startMotor(RunReason r) {
  if (cfg.motorType == MOTOR_STARTER) pulseRelay(RELAY1_PIN);   // press START; the starter holds itself on
  else relayWrite(RELAY1_PIN, true);                            // DIRECT / CONTACTOR: hold ON while running
  digitalWrite(LED_PIN, HIGH);
  motorOn = true; runReason = r; motorStartAt = millis();
  riseBase = -1;                                                // dry-run stop: measured from the first reading
  if (r == R_MANUAL) manualUntil = millis() + (fillMode ? (uint32_t)cfg.maxRunMin * 60000UL : MANUAL_TIMEOUT_MS);
  fillMode = false;
  logEvent(String("MOTOR ON (") + reasonName(r) + ")");
}

void stopMotor(const String& why) {
  if (cfg.motorType == MOTOR_STARTER) pulseRelay(RELAY2_PIN);   // press STOP (harmless if already stopped)
  else relayWrite(RELAY1_PIN, false);
  digitalWrite(LED_PIN, LOW);
  if (motorOn) {
    uint32_t ran = (millis() - motorStartAt) / 1000UL;
    logEvent("MOTOR OFF - " + why + " (ran " + String(ran / 60) + " min " + String(ran % 60) + " s)");
  }
  motorOn = false; runReason = R_NONE; lastStopAt = millis();
}

void setFault(const String& why) {
  stopMotor("FAULT: " + why);
  faulted = true; faultText = why; faultAt = millis();
}

// Dry-run stop: true when the overhead tank hasn't risen NORISE_PCT within cfg.noRiseMin minutes
bool noRiseFault(float ohLevel, uint32_t now) {
  if (!cfg.noRiseMin || ohLevel < 0) return false;
  if (riseBase < 0 || ohLevel >= riseBase + NORISE_PCT) { riseBase = ohLevel; riseBaseAt = now; return false; }
  if (ohLevel < riseBase) riseBase = ohLevel;                   // a dip (water being used): count the rise from the lowest
  return now - riseBaseAt >= cfg.noRiseMin * 60000UL;
}

void controlLogic() {
  uint32_t now = millis();
  int  oh = firstOfType('O'), gr = firstOfType('G');
  bool ohOk = sensorOnline(oh), grOk = sensorOnline(gr);
  float ohLevel = ohOk ? sensors[oh].level : -1;
  float grLevel = grOk ? sensors[gr].level : -1;

  // Ground tank latch with hysteresis: low at <= min, OK again at > min + 5 %
  if (gr >= 0 && grOk && grLevel >= 0) {
    if (grLevel <= cfg.gndMin) groundLowLatch = true;
    else if (grLevel > cfg.gndMin + GROUND_HYST_PCT) groundLowLatch = false;
  }

  if (faulted) {
    if (motorOn) stopMotor("fault");
    if (now - faultAt >= FAULT_RETRY_MS) { faulted = false; logEvent("fault cleared after 30 min, auto resumes"); }
    pending = R_NONE;
    return;
  }

  if (autoPaused && (int32_t)(now - autoPausedUntil) >= 0) { autoPaused = false; logEvent("auto mode resumed"); }

  // ---------- Motor running: check every stop rule ----------
  if (motorOn) {
    if (!ohOk)                                    stopMotor("overhead sensor offline");
    else if (ohLevel < 0)                         stopMotor("overhead sensor error");
    else if (ohLevel >= cfg.ohHigh)               stopMotor("overhead tank full");
    else if (sensors[oh].flags & FLAG_OVERFLOW)   stopMotor("overflow");
    else if (gr >= 0 && !grOk)                    stopMotor("ground sensor offline");
    else if (gr >= 0 && grLevel < 0)              stopMotor("ground sensor error (dry-run protection)");
    else if (gr >= 0 && groundLowLatch)           stopMotor("ground tank low (dry-run protection)");
    else if (noRiseFault(ohLevel, now))           setFault("water not rising for " + String(cfg.noRiseMin) + " min - pump dry, no water at the source, or pipe blocked");
    else if (now - motorStartAt >= cfg.maxRunMin * 60000UL) setFault("max run time reached - check pump and pipes");
    else if (runReason == R_MANUAL && (int32_t)(now - manualUntil) >= 0) stopMotor("manual 20 min timeout");
    else if (voltBad)                             stopMotor("mains voltage " + String(meterV, 0) + " V out of range");
    else if (meterFresh() && cfg.aMax > 0 && meterA > cfg.aMax && (overSince ? now - overSince >= 3000UL : (overSince = now, false)))
      setFault("overload: motor current " + String(meterA, 1) + " A above " + String(cfg.aMax, 1) + " A - check the pump and its wiring");
    else if (meterFresh() && cfg.dryAmps > 0 && now - motorStartAt > 15000UL && meterA < cfg.dryAmps && (drySince ? now - drySince >= 20000UL : (drySince = now, false)))
      setFault("dry run: motor current " + String(meterA, 1) + " A below " + String(cfg.dryAmps, 1) + " A - no water at the source or the pump lost its prime");
    if (!meterFresh() || cfg.aMax <= 0 || meterA <= cfg.aMax) overSince = 0;
    if (!meterFresh() || cfg.dryAmps <= 0 || meterA >= cfg.dryAmps) drySince = 0;
    return;
  }
  overSince = drySince = 0;

  // ---------- Motor off: should it start? ----------
  RunReason want = R_NONE;
  if (pending != R_NONE) want = pending;
  else if (!autoPaused && ohOk && ohLevel >= 0 && ohLevel < cfg.ohLow) want = R_AUTO;
  if (want == R_NONE) return;

  // Interlocks - a start is refused if any fails
  String block;
  if (!ohOk)                                   block = "overhead sensor offline";
  else if (ohLevel < 0)                        block = "overhead sensor error";
  else if (ohLevel >= cfg.ohHigh)              block = "overhead tank already full";
  else if (gr >= 0 && !grOk)                   block = "ground sensor offline";
  else if (gr >= 0 && grLevel < 0)             block = "ground sensor error";
  else if (gr >= 0 && groundLowLatch)          block = "ground tank low";
  else if (voltBad)                            block = "mains voltage " + String(meterV, 0) + " V out of range";

  if (block.length()) {
    if (pending != R_NONE) { logEvent(String(reasonName(pending)) + " start refused - " + block); pending = R_NONE; }
    return;
  }

  // Minimum OFF time between starts (keep the request waiting)
  uint32_t minOffMs = cfg.minOffMin * 60000UL;
  if (now - lastStopAt < minOffMs) {
    static uint32_t lastNote = 0;
    if (pending != R_NONE && now - lastNote > 30000UL) {
      lastNote = now;
      Serial.printf("waiting %lu s (minimum OFF time) before starting\n",
                    (unsigned long)((minOffMs - (now - lastStopAt)) / 1000UL));
    }
    return;
  }

  pending = R_NONE;
  startMotor(want);
}

void checkSchedules() {
  struct tm t;
  if (!timeValid(t)) return;                        // no time yet (needs Wi-Fi once)
  int m = t.tm_hour * 60 + t.tm_min;
  if (m == lastSchedMinute) return;
  lastSchedMinute = m;
  for (uint8_t i = 0; i < schedCount; i++) {
    if (scheds[i].onMin == m && !motorOn) { pending = R_SCHEDULE; logEvent("schedule ON time " + hhmm(m)); }
    if (scheds[i].offMin == m && motorOn && runReason == R_SCHEDULE) stopMotor("schedule OFF time " + hhmm(m));
  }
}

// =====================================================================
//  Display (Serial Monitor)
// =====================================================================
void printInfo() {
  struct tm t;
  bool tOk = timeValid(t);
  bool wifiUp = WiFi.status() == WL_CONNECTED;
  uint32_t now = millis();

  Serial.println();
  Serial.println(F("============= MOTOR CONTROLLER ============="));
  Serial.printf("Device ID          : %s\n", deviceId.c_str());
  Serial.printf("Firmware           : %s\n", FW_VERSION);
  Serial.printf("App slot           : %s (state at boot: %s, now: %s)\n", otaSlot.c_str(), otaBootState.c_str(), otaStateNow().c_str());
  Serial.printf("Update trial       : %s\n", otaTrialText().c_str());
  Serial.printf("LoRa radio         : %s   Network ID %u", loraOk ? "OK" : "NOT FOUND", cfg.networkId);
  if (loraRestarts) Serial.printf("   (restarted %u times)", loraRestarts);
  Serial.println();
  Serial.println(F("--- Wi-Fi ----------------------------------"));
  Serial.printf("SSID               : %s\n", cfg.ssid.length() ? cfg.ssid.c_str() : "NOT SET");
  Serial.printf("Password           : %s\n", cfg.pass.length() ? "********" : "NOT SET");
  if (wifiUp) Serial.printf("Status             : CONNECTED  IP %s  RSSI %d dBm\n",
                            WiFi.localIP().toString().c_str(), WiFi.RSSI());
  else        Serial.println(F("Status             : NOT CONNECTED (motor control still works)"));
  Serial.printf("Time               : %s\n", tOk ? clockText().c_str() : "not synced (needs Wi-Fi once)");
  Serial.printf("MQTT broker        : %s\n", cfg.mqttHost.length() ? cfg.mqttHost.c_str() : "NOT SET (SET MQTT <broker host[:port]>)");
  if (cfg.mqttHost.length()) {
    Serial.printf("MQTT login         : %s\n", cfg.mqttUser.length() ? cfg.mqttUser.c_str() : "none");
    Serial.printf("MQTT client ID     : %s\n", mqttClientId().c_str());
    Serial.printf("MQTT topics        : %s  and  %s\n", mqttTopic("telemetry").c_str(), mqttTopic("cmd").c_str());
    Serial.printf("MQTT status        : %s\n", mqtt.connected() ? "CONNECTED" : mqttStateText(mqtt.state()).c_str());
  }
  Serial.printf("Web app (HTTP)     : %s\n", cfg.server.length() ? cfg.server.c_str() : cfg.mqttHost.length() ? "not used (MQTT is set)" : "NOT SET (SET SERVER http://<pc ip>:8000)");
  Serial.printf("Server key         : %s\n", cfg.key.length() ? "set" : "NOT SET (SET KEY <key>)");
  if ((cfg.server.length() || cfg.mqttHost.length()) && cfg.key.length())
    Serial.printf("Last report        : %s\n", lastHttpCode == 200 ? (String("OK, ") + String((millis() - lastReportOkAt) / 1000UL) + " s ago").c_str()
                                               : lastHttpCode == 401 ? "REJECTED - wrong server key"
                                               : lastHttpCode ? (String("failed (") + lastHttpCode + ")").c_str() : "not yet");
  Serial.println(F("--- Thresholds -----------------------------"));
  Serial.printf("Overhead motor ON  : below %.0f %%\n", cfg.ohLow);
  Serial.printf("Overhead motor OFF : at %.0f %%\n", cfg.ohHigh);
  Serial.printf("Ground minimum     : %.0f %% (no pumping below)\n", cfg.gndMin);
  Serial.printf("Max run time       : %u min\n", cfg.maxRunMin);
  Serial.printf("Min OFF time       : %u min\n", cfg.minOffMin);
  if (cfg.noRiseMin) Serial.printf("Dry-run stop       : overhead must rise %.0f %% every %u min while running\n", NORISE_PCT, cfg.noRiseMin);
  else               Serial.println(F("Dry-run stop       : OFF (SET NORISE <min> to turn on)"));
  if (cfg.meterOn) {
    if (meterFresh()) Serial.printf("Energy meter       : %.1f V  %.2f A  %.0f W  %.3f kWh  %.1f Hz  PF %.2f\n", meterV, meterA, meterW, meterKwh, meterHz, meterPf);
    else              Serial.println(F("Energy meter       : ON, but no answer (check the wiring: TX->16, RX->25)"));
    Serial.printf("Voltage window     : %s%s\n", (cfg.vMin > 0 || cfg.vMax > 0) ? (String(cfg.vMin, 0) + "-" + String(cfg.vMax, 0) + " V").c_str() : "off",
                  voltBad ? "  (OUT OF RANGE: motor kept off)" : "");
    Serial.printf("Current limits     : overload %s, dry run %s\n", cfg.aMax > 0 ? (String(cfg.aMax, 1) + " A").c_str() : "off",
                  cfg.dryAmps > 0 ? (String(cfg.dryAmps, 1) + " A").c_str() : "off");
  } else Serial.println(F("Energy meter       : OFF (SET METER ON when a PZEM-004T is fitted)"));
  if (cfg.flowOn) Serial.printf("Flow meter         : %.1f L/min now, %.1f L since start-up (%.0f pulses per litre)\n", flowLpm, flowLitres(), cfg.flowK);
  else            Serial.println(F("Flow meter         : OFF (SET FLOW ON when one is fitted)"));
  Serial.printf("--- Sensors (%u linked) ----------------------\n", sensorCount);
  if (!sensorCount) Serial.println(F("none - add with SENSOR ADD <id> OVERHEAD|GROUND|OTHER"));
  for (uint8_t i = 0; i < sensorCount; i++) {
    SensorSlot& s = sensors[i];
    Serial.printf("%u  %-12s %-8s ", i + 1, s.id.c_str(), typeName(s.type));
    if (!s.seen) { Serial.println("never heard"); continue; }
    if (s.level >= 0) Serial.printf("%5.1f %%  ", s.level); else Serial.print(" ERR    ");
    Serial.printf("RSSI %4d  %lu s ago%s\n", s.rssi, (unsigned long)((now - s.lastSeen) / 1000UL),
                  sensorOnline(i) ? "" : "  OFFLINE");
  }
  Serial.println(F("--- User -----------------------------------"));
  Serial.printf("User ID            : %s\n", cfg.userId.length() ? cfg.userId.c_str() : "NOT SET");
  Serial.printf("Owner email        : %s\n", cfg.ownerEmail.length() ? cfg.ownerEmail.c_str() : "NOT SET");
  Serial.println(F("--- Motor ----------------------------------"));
  if (autoPaused) Serial.printf("Mode               : AUTO PAUSED (manual OFF, %lu min left)\n",
                                (unsigned long)((autoPausedUntil - now) / 60000UL + 1));
  else            Serial.println(F("Mode               : AUTO"));
  if (motorOn) {
    uint32_t ran = (now - motorStartAt) / 1000UL;
    Serial.printf("Relay 1 (motor)    : ON  (%s, running %lu min %lu s)\n", reasonName(runReason),
                  (unsigned long)(ran / 60), (unsigned long)(ran % 60));
  } else Serial.println(F("Relay 1 (motor)    : OFF"));
  Serial.printf("Motor switched by  : %s%s\n", motorTypeName(cfg.motorType),
                cfg.motorType == MOTOR_STARTER ? (String(" (Relay 1 = START, Relay 2 = STOP, pulse ") + cfg.pulseMs + " ms)").c_str() : "");
  if (cfg.motorType != MOTOR_STARTER) Serial.println(F("Relay 2            : spare"));
  Serial.printf("Fault              : %s\n", faulted ? faultText.c_str() : "none");
  Serial.print("Schedules          : ");
  if (!schedCount) Serial.println("none");
  for (uint8_t i = 0; i < schedCount; i++)
    Serial.printf("%s%u) %s-%s", i ? ", " : "", i + 1, hhmm(scheds[i].onMin).c_str(), hhmm(scheds[i].offMin).c_str());
  if (schedCount) Serial.println();
  Serial.printf("Last event         : %s\n", lastEvent.c_str());
  if (isConfigured()) Serial.println(F("Status             : CONFIGURED"));
  else Serial.printf("Status             : NOT CONFIGURED - needs%s%s (type HELP)\n",
                     cfg.userId.length() ? "" : " user ID", firstOfType('O') >= 0 ? "" : " overhead sensor");
  Serial.println(F("============================================"));
}

// One JSON line for the web app (Web Serial)
void printJson() {
  uint32_t now = millis();
  String j = "{\"device\":\"motor\",\"deviceId\":\"" + deviceId + "\",\"fw\":\"" FW_VERSION "\"";
  j += ",\"wifi\":{\"ssid\":\"" + cfg.ssid + "\",\"ssid2\":\"" + cfg.ssid2 + "\",\"connected\":" + (WiFi.status() == WL_CONNECTED ? "true" : "false") +
       ",\"ip\":\"" + (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("")) + "\",\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0) + "}";
  j += ",\"server\":{\"url\":\"" + cfg.server + "\",\"key\":" + (cfg.key.length() ? "true" : "false") +
       ",\"lastCode\":" + String(lastHttpCode) + ",\"okAgoS\":" + String(lastReportOkAt ? (long)((now - lastReportOkAt) / 1000UL) : -1L) + "}";
  j += ",\"mqtt\":{\"host\":\"" + jsonEscape(cfg.mqttHost) + "\",\"user\":\"" + jsonEscape(cfg.mqttUser) +
       "\",\"clientId\":\"" + jsonEscape(cfg.mqttId) + "\",\"base\":\"" + jsonEscape(cfg.mqttBase) + "\",\"connected\":" +
       (mqtt.connected() ? "true" : "false") + ",\"state\":" + String(cfg.mqttHost.length() ? mqtt.state() : 0) + "}";
  j += ",\"thresholds\":{\"ohLow\":" + String(cfg.ohLow, 0) + ",\"ohHigh\":" + String(cfg.ohHigh, 0) +
       ",\"gndMin\":" + String(cfg.gndMin, 0) + ",\"maxRunMin\":" + String(cfg.maxRunMin) +
       ",\"minOffMin\":" + String(cfg.minOffMin) + ",\"noRiseMin\":" + String(cfg.noRiseMin) + "}";
  j += ",\"lora\":{\"ok\":" + String(loraOk ? "true" : "false") + ",\"restarts\":" + String(loraRestarts) +
       ",\"heardAgoS\":" + String(loraLastPacketAt ? (long)((now - loraLastPacketAt) / 1000UL) : -1L) + "}";
  j += ",\"sensorCount\":" + String(sensorCount) + ",\"sensors\":[";
  for (uint8_t i = 0; i < sensorCount; i++) {
    SensorSlot& s = sensors[i];
    if (i) j += ",";
    j += "{\"id\":\"" + s.id + "\",\"type\":\"" + typeName(s.type) + "\",\"level\":" + String(s.level, 1) +
         ",\"rssi\":" + String(s.rssi) + ",\"snr\":" + String(s.snr, 1) + ",\"battery_mv\":" + String(s.battMv) +
         ",\"down_rssi\":" + String(s.downRssi) + ",\"flags\":" + String(s.flags) + ",\"distance_mm\":" + String(s.distanceMm) +
         ",\"age_s\":" + String(s.seen ? (long)((now - s.lastSeen) / 1000UL) : -1L) + ",\"online\":" + (sensorOnline(i) ? "true" : "false") + "}";
  }
  j += "],\"user\":{\"userId\":\"" + cfg.userId + "\",\"email\":\"" + cfg.ownerEmail + "\"}";
  j += ",\"motor\":{\"on\":" + String(motorOn ? "true" : "false") + ",\"reason\":\"" + reasonName(runReason) +
       "\",\"runS\":" + String(motorOn ? (now - motorStartAt) / 1000UL : 0) +
       ",\"autoPaused\":" + (autoPaused ? "true" : "false") + ",\"fault\":\"" + (faulted ? faultText : "") +
       "\",\"type\":\"" + motorTypeName(cfg.motorType) + "\",\"pulseMs\":" + String(cfg.pulseMs) + "}";
  j += ",\"schedules\":[";
  for (uint8_t i = 0; i < schedCount; i++) {
    if (i) j += ",";
    j += "{\"on\":\"" + hhmm(scheds[i].onMin) + "\",\"off\":\"" + hhmm(scheds[i].offMin) + "\"}";
  }
  j += "],\"ota\":{\"slot\":\"" + otaSlot + "\",\"bootState\":\"" + otaBootState + "\",\"state\":\"" + otaStateNow() +
       "\",\"trial\":" + (otaTrial ? "true" : "false") + ",\"confirmedAtS\":" + String(otaConfirmedAt ? (long)(otaConfirmedAt / 1000UL) : -1L) + "}";
  j += ",\"log\":{\"kept\":" + String(evCount) + ",\"next\":" + String(evNext) + ",\"acked\":" + String(evAcked) + "}";
  j += ",\"configured\":" + String(isConfigured() ? "true" : "false") + "}";
  Serial.println(j);
}

void printHelp() {
  Serial.println(F("\nCommands (Serial Monitor, 115200 baud, Newline):"));
  Serial.println(F("  INFO | JSON                    show details / as JSON for the web app"));
  Serial.println(F("  LOG                            event log (sent to the web app, kept through power cuts)"));
  Serial.println(F("  SET USER <id>                  user ID"));
  Serial.println(F("  SET EMAIL <email>              owner email"));
  Serial.println(F("  SET SSID <wifi name>           Wi-Fi name (spaces allowed)"));
  Serial.println(F("  SET PASS <wifi password>       Wi-Fi password, then connects"));
  Serial.println(F("  SET NET <1-65535>              home network ID (same on every sensor)"));
  Serial.println(F("  SET MQTT <host[:port]> | OFF   MQTT broker (reports every 30 s; port 8883 = TLS)"));
  Serial.println(F("  SET MQTTUSER <name> | -        broker login, if it needs one"));
  Serial.println(F("  SET MQTTPASS <password> | -"));
  Serial.println(F("  SET MQTTID <client id> | -     client ID the broker expects (default: the device ID)"));
  Serial.println(F("  SET MQTTBASE <topic base> | -  e.g. devices/dev_1234 -> .../telemetry and .../cmd (default: wlc/<device ID>)"));
  Serial.println(F("  SET SSID2 <name> / SET PASS2 <pw>  second Wi-Fi, joined when the first isn't there (SET SSID2 - removes it)"));
  Serial.println(F("  SET SERVER <http://ip:8000>    web app address, used only when MQTT is OFF"));
  Serial.println(F("  OTA <http(s) url> <md5>        firmware update over Wi-Fi (sent by the web app)"));
  Serial.println(F("  SET KEY <server key>           key shown when the controller was registered"));
  Serial.println(F("  SET LOW <%>   SET HIGH <%>     overhead motor ON below / OFF at"));
  Serial.println(F("  SET GMIN <%>                   ground tank minimum"));
  Serial.println(F("  SET MAXRUN <min>  SET MINOFF <min>"));
  Serial.println(F("  SET NORISE <min> | 0           dry-run stop: fault if the overhead tank doesn't rise 2 % in this time"));
  Serial.println(F("  SET MOTORTYPE DIRECT|CONTACTOR|STARTER   how the motor is switched"));
  Serial.println(F("  SET PULSE <200-3000>           STARTER: START/STOP press length in ms"));
  Serial.println(F("  SET METER ON|OFF               PZEM-004T energy meter (volts, amps, units)"));
  Serial.println(F("  SET VMIN <V>  SET VMAX <V>     keep the motor off outside this mains voltage (0 = no limit)"));
  Serial.println(F("  SET AMAX <A>  SET DRYAMPS <A>  overload / dry-run current limits (0 = off)"));
  Serial.println(F("  SET FLOW ON|OFF  SET FLOWK <n> pulse flow meter and its pulses per litre"));
  Serial.println(F("  SENSOR ADD <id> OVERHEAD|GROUND|OTHER   link a sensor node (OTHER: shown in the web app, not used for the motor)"));
  Serial.println(F("  SENSOR DEL <id>                unlink a sensor node"));
  Serial.println(F("  MOTOR ON | MOTOR OFF           manual (OFF pauses auto for 60 min)"));
  Serial.println(F("  MOTOR FILL                     run until the overhead tank is full (not just 20 min)"));
  Serial.println(F("  MODE AUTO                      resume auto now"));
  Serial.println(F("  SCHED ADD <HH:MM> <HH:MM>      ON time, OFF time (max 4)"));
  Serial.println(F("  SCHED DEL <n> | SCHED CLEAR"));
  Serial.println(F("  FAULT RESET                    clear a fault"));
  Serial.println(F("  TEST RELAY 1|2                 1 s pulse (motor must be OFF; STARTER: only 2)"));
  Serial.println(F("  RESET YES | REBOOT"));
  Serial.println(F("  TEST WDT                       freeze on purpose: the watchdog must restart it within 15 s (motor OFF)"));
}

// =====================================================================
//  USB commands
// =====================================================================
String restAfter(const String& line, int words) {    // text after the first <words> words
  int pos = 0;
  for (int w = 0; w < words; w++) {
    pos = line.indexOf(' ', pos);
    if (pos < 0) return "";
    while (pos < (int)line.length() && line[pos] == ' ') pos++;
  }
  String r = line.substring(pos); r.trim(); return r;
}

void handleCommand(String line) {
  line.trim();
  if (!line.length()) return;
  String up = line; up.toUpperCase();

  if (up == "HELP") { printHelp(); return; }
  if (up == "INFO") { printInfo(); return; }
  if (up == "JSON") { printJson(); return; }
  if (up == "LOG")  { printLog(); return; }
  if (up == "REBOOT") { stopMotor("reboot"); out.println("OK rebooting"); evSave(); delay(200); ESP.restart(); }
  if (up == "RESET YES") { stopMotor("settings reset"); clearConfig(); startWifi(); out.println("OK settings cleared"); printInfo(); return; }
  if (up == "MOTOR ON") {
    if (motorOn) { out.println("OK motor already ON"); return; }
    pending = R_MANUAL; autoPaused = false; out.println("OK manual ON requested"); return;
  }
  if (up == "MOTOR FILL") {                           // run until the tank is full: the usual stops (full, ground low, no rise, max run) all still apply
    if (motorOn) {
      if (runReason == R_MANUAL) manualUntil = millis() + (uint32_t)cfg.maxRunMin * 60000UL;
      out.println("OK motor already ON, will run until the tank is full"); return;
    }
    fillMode = true; pending = R_MANUAL; autoPaused = false; out.println("OK filling until the tank is full"); return;
  }
  if (up == "MOTOR OFF") {
    pending = R_NONE;
    stopMotor("manual OFF");
    autoPaused = true; autoPausedUntil = millis() + MANUAL_PAUSE_MS;
    out.println("OK motor OFF, auto paused for 60 min (MODE AUTO to resume)"); return;
  }
  if (up == "MODE AUTO") { autoPaused = false; out.println("OK auto mode"); return; }
  if (up == "FAULT RESET") { faulted = false; out.println("OK fault cleared"); return; }
  if (up == "SCHED CLEAR") { schedCount = 0; saveConfig(); out.println("OK schedules cleared"); return; }

  if (up.startsWith("TEST RELAY ")) {
    int r = restAfter(up, 2).toInt();
    if (motorOn) { out.println("ERR stop the motor first"); return; }
    if (r != 1 && r != 2) { out.println("ERR TEST RELAY 1 or 2"); return; }
    // In STARTER mode relay 1 is the START button: a test pulse would start the motor unnoticed
    if (r == 1 && cfg.motorType == MOTOR_STARTER) { out.println("ERR STARTER mode: relay 1 starts the motor, test with MOTOR ON / MOTOR OFF"); return; }
    uint8_t pin = r == 1 ? RELAY1_PIN : RELAY2_PIN;
    relayWrite(pin, true); delay(1000); relayWrite(pin, false);
    out.printf("OK relay %d pulsed 1 s\n", r); return;
  }

  if (up.startsWith("SENSOR ADD ")) {
    String rest = restAfter(line, 2);
    int sp = rest.indexOf(' ');
    if (sp < 0) { out.println("ERR use: SENSOR ADD <id> OVERHEAD|GROUND|OTHER"); return; }
    String id = rest.substring(0, sp); String t = rest.substring(sp + 1); t.trim(); t.toUpperCase();
    char type = t == "OVERHEAD" ? 'O' : t == "GROUND" ? 'G' : t == "OTHER" ? 'X' : 0;
    if (!type) { out.println("ERR type must be OVERHEAD, GROUND or OTHER"); return; }
    if (id.indexOf(',') >= 0 || id.indexOf(';') >= 0 || id.indexOf(':') >= 0) { out.println("ERR bad sensor ID"); return; }
    int idx = findSensor(id);
    if (idx < 0) {
      if (sensorCount >= MAX_SENSORS) { out.println("ERR 8 sensors already linked"); return; }
      idx = sensorCount++;
      sensors[idx].id = id; sensors[idx].level = -1; sensors[idx].distanceMm = 0; sensors[idx].flags = 0; sensors[idx].rssi = 0;
      sensors[idx].snr = 0; sensors[idx].battMv = -1; sensors[idx].downRssi = 0;
      sensors[idx].lastSeen = 0; sensors[idx].lastSeq = 0; sensors[idx].seen = false;
    }
    sensors[idx].type = type;
    saveConfig();
    out.printf("OK sensor %s linked as %s\n", id.c_str(), typeName(type));
    int same = 0; for (uint8_t i = 0; i < sensorCount; i++) if (sensors[i].type == type) same++;
    if (same > 1 && type != 'X') out.println("NOTE v0.1 uses the first linked sensor of each type for motor logic");
    return;
  }
  if (up.startsWith("SENSOR DEL ")) {
    String id = restAfter(line, 2);
    int idx = findSensor(id);
    if (idx < 0) { out.println("ERR sensor not linked"); return; }
    for (uint8_t i = idx; i + 1 < sensorCount; i++) sensors[i] = sensors[i + 1];
    sensorCount--;
    saveConfig();
    out.printf("OK sensor %s removed\n", id.c_str());
    return;
  }

  if (up.startsWith("SCHED ADD ")) {
    String rest = restAfter(line, 2);
    int sp = rest.indexOf(' ');
    int on  = sp > 0 ? parseHHMM(rest.substring(0, sp)) : -1;
    int off = sp > 0 ? parseHHMM(restAfter(rest, 1)) : -1;
    if (on < 0 || off < 0 || on == off) { out.println("ERR use: SCHED ADD 06:00 06:30"); return; }
    if (schedCount >= MAX_SCHED) { out.println("ERR 4 schedules max"); return; }
    scheds[schedCount].onMin = on; scheds[schedCount].offMin = off; schedCount++;
    saveConfig();
    out.printf("OK schedule %u: ON %s, OFF %s\n", schedCount, hhmm(on).c_str(), hhmm(off).c_str());
    struct tm t; if (!timeValid(t)) out.println("NOTE time not synced yet - schedules run once Wi-Fi gives the time");
    return;
  }
  if (up.startsWith("SCHED DEL ")) {
    int k = restAfter(up, 2).toInt();
    if (k < 1 || k > schedCount) { out.println("ERR no such schedule"); return; }
    for (uint8_t i = k - 1; i + 1 < schedCount; i++) scheds[i] = scheds[i + 1];
    schedCount--;
    saveConfig();
    out.printf("OK schedule %d removed\n", k);
    return;
  }

  if (up.startsWith("OTA ")) {                       // OTA <http url> <md5>
    String url = restAfter(line, 1); int sp = url.indexOf(' ');
    String md5 = sp > 0 ? restAfter(url, 1) : String(""); if (sp > 0) url = url.substring(0, sp);
    md5.toLowerCase();
    if (!(url.startsWith("http://") || url.startsWith("https://")) || md5.length() != 32) { out.println("ERR use: OTA <http(s) url> <md5>"); return; }
    for (size_t i = 0; i < md5.length(); i++) if (!isxdigit(md5[i])) { out.println("ERR bad md5"); return; }
    if (motorOn) { out.println("ERR stop the motor first (an update restarts the controller)"); return; }
    if (WiFi.status() != WL_CONNECTED) { out.println("ERR no Wi-Fi"); return; }
    otaUpdate(url, md5);                             // returns only if the update failed
    return;
  }

  if (up.startsWith("SET ")) {
    String key = up.substring(4); int sp = key.indexOf(' ');
    if (sp < 0) { out.println("ERR use: SET <KEY> <VALUE>"); return; }
    key = key.substring(0, sp);
    String val = restAfter(line, 2);
    float f = val.toFloat(); long n = val.toInt();

    if      (key == "USER")  { if (!val.length() || val.length() > 32) { out.println("ERR bad user ID"); return; } cfg.userId = val; }
    else if (key == "EMAIL") { if (val.indexOf('@') < 1) { out.println("ERR bad email"); return; } cfg.ownerEmail = val; }
    else if (key == "SSID")  { if (!val.length() || val.length() > 32) { out.println("ERR bad SSID"); return; } cfg.ssid = val; }
    else if (key == "PASS")  { if (val.length() > 63) { out.println("ERR password too long"); return; } cfg.pass = val; }
    else if (key == "SSID2") { if (val == "-") { cfg.ssid2 = ""; cfg.pass2 = ""; }                 // - removes the second network
                               else { if (!val.length() || val.length() > 32) { out.println("ERR bad SSID"); return; } cfg.ssid2 = val; cfg.pass2 = ""; } }   // send PASS2 next
    else if (key == "PASS2") { if (val.length() > 63) { out.println("ERR password too long"); return; } cfg.pass2 = (val == "-") ? "" : val; }
    else if (key == "SERVER"){ String v = val; while (v.endsWith("/")) v.remove(v.length() - 1);
                               if (!v.startsWith("http://") && !v.startsWith("https://")) { out.println("ERR SERVER must start with http://"); return; }
                               cfg.server = v; nextReportIn = 1000; lastReport = millis(); }
    else if (key == "KEY")   { if (val.length() < 8 || val.length() > 80) { out.println("ERR bad key"); return; } cfg.key = val; nextReportIn = 1000; lastReport = millis(); }
    else if (key == "MQTT")  { String v = val; bool tls = v.startsWith("mqtts://") || v.startsWith("ssl://");
                               int scheme = v.indexOf("://"); if (scheme >= 0) v = v.substring(scheme + 3);
                               while (v.endsWith("/")) v.remove(v.length() - 1);
                               String u = v; u.toUpperCase();
                               if (u == "OFF" || u == "NONE" || u == "-") v = "";
                               else if (v.length() < 3 || v.length() > 100 || v.indexOf(' ') >= 0) { out.println("ERR MQTT <broker host[:port]> or OFF"); return; }
                               else if (tls && v.indexOf(':') < 0) v += ":8883";
                               cfg.mqttHost = v; mqttRestart(); }
    else if (key == "MQTTUSER") { if (val.length() > 64) { out.println("ERR name too long"); return; } cfg.mqttUser = val == "-" ? String("") : val; mqttRestart(); }
    else if (key == "MQTTID")   { if (val.length() > 64 || val.indexOf(' ') >= 0) { out.println("ERR bad client ID"); return; } cfg.mqttId = val == "-" ? String("") : val; mqttRestart(); }
    else if (key == "MQTTBASE") { String v = val == "-" ? String("") : val; while (v.endsWith("/")) v.remove(v.length() - 1);
                                  if (v.length() > 100 || v.indexOf(' ') >= 0 || v.indexOf('#') >= 0 || v.indexOf('+') >= 0) { out.println("ERR bad topic base"); return; }
                                  cfg.mqttBase = v; mqttRestart(); }
    else if (key == "MQTTPASS") { if (val.length() > 128) { out.println("ERR password too long"); return; } cfg.mqttPass = val == "-" ? String("") : val; mqttRestart(); }
    else if (key == "NET")   { if (n < 1 || n > 65535) { out.println("ERR NET 1-65535"); return; } cfg.networkId = n; }
    else if (key == "LOW")   { if (f < 5 || f >= cfg.ohHigh - 10) { out.println("ERR LOW must be 5 and at least 10 below HIGH"); return; } cfg.ohLow = f; }
    else if (key == "HIGH")  { if (f > 100 || f <= cfg.ohLow + 10) { out.println("ERR HIGH max 100 and at least 10 above LOW"); return; } cfg.ohHigh = f; }
    else if (key == "GMIN")  { if (f < 5 || f > 80) { out.println("ERR GMIN 5-80"); return; } cfg.gndMin = f; }
    else if (key == "MAXRUN"){ if (n < 5 || n > 240) { out.println("ERR MAXRUN 5-240 min"); return; } cfg.maxRunMin = n; }
    else if (key == "MINOFF"){ if (n < 1 || n > 60) { out.println("ERR MINOFF 1-60 min"); return; } cfg.minOffMin = n; }
    else if (key == "NORISE"){ if (n < 0 || n > 120 || (n > 0 && n < 3)) { out.println("ERR NORISE 3-120 min, or 0 = off"); return; } cfg.noRiseMin = n; }
    else if (key == "MOTORTYPE") {
      String v = val; v.toUpperCase();
      uint8_t t = v == "DIRECT" ? MOTOR_DIRECT : v == "CONTACTOR" ? MOTOR_CONTACTOR : v == "STARTER" ? MOTOR_STARTER : 255;
      if (t == 255) { out.println("ERR MOTORTYPE DIRECT, CONTACTOR or STARTER"); return; }
      if (motorOn) { out.println("ERR stop the motor first"); return; }
      relayWrite(RELAY1_PIN, false); relayWrite(RELAY2_PIN, false);   // start the new wiring from a clean state
      cfg.motorType = t;
    }
    else if (key == "PULSE") { if (n < 200 || n > 3000) { out.println("ERR PULSE 200-3000 ms"); return; } cfg.pulseMs = n; }
    else if (key == "METER") { String v = val; v.toUpperCase(); if (v != "ON" && v != "OFF") { out.println("ERR METER ON or OFF"); return; }
                               cfg.meterOn = v == "ON"; meterOk = false; }
    else if (key == "VMIN")  { if (f != 0 && (f < 100 || f > 240)) { out.println("ERR VMIN 100-240 V, or 0 = off"); return; } cfg.vMin = f; }
    else if (key == "VMAX")  { if (f != 0 && (f < 200 || f > 300)) { out.println("ERR VMAX 200-300 V, or 0 = off"); return; } cfg.vMax = f; }
    else if (key == "AMAX")  { if (f < 0 || f > 100) { out.println("ERR AMAX 0-100 A (0 = off)"); return; } cfg.aMax = f; }
    else if (key == "DRYAMPS") { if (f < 0 || f > 50) { out.println("ERR DRYAMPS 0-50 A (0 = off)"); return; } cfg.dryAmps = f; }
    else if (key == "FLOW")  { String v = val; v.toUpperCase(); if (v != "ON" && v != "OFF") { out.println("ERR FLOW ON or OFF"); return; } cfg.flowOn = v == "ON"; }
    else if (key == "FLOWK") { if (f < 1 || f > 10000) { out.println("ERR FLOWK 1-10000 pulses per litre"); return; } cfg.flowK = f; }
    else { out.println("ERR unknown key, type HELP"); return; }

    saveConfig();
    out.printf("OK %s = %s\n", key.c_str(), (key == "PASS" || key == "PASS2" || key == "KEY" || key == "MQTTPASS") ? "********" : val.c_str());
    // Not straight away: the web app sends SSID and PASS one after the other, and a Wi-Fi restart in between
    // would drop the second one. Restart once, a few seconds after the last of them.
    if (key == "SSID" || key == "PASS") wifiRestartAt = millis() | 1;
    return;
  }

  out.println("ERR unknown command, type HELP");
}

void handleSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      String up = serialLine; up.trim(); up.toUpperCase();
      if (up == "TEST WDT") {                          // USB only: prove the watchdog restarts a frozen controller
        serialLine = "";
        if (motorOn) { Serial.println("ERR stop the motor first (MOTOR OFF)"); continue; }
        relayWrite(RELAY1_PIN, false); relayWrite(RELAY2_PIN, false);
        logEvent("TEST WDT: freezing on purpose");
        evSave();
        Serial.printf("OK freezing on purpose: the watchdog restarts the controller within %lu s\n", (unsigned long)(WDT_TIMEOUT_MS / 1000));
        Serial.flush();
        while (true) { }                               // never returns: only the watchdog gets us out
      }
      if (serialLine.length()) { handleCommand(serialLine); serialLine = ""; }
    } else if (serialLine.length() < 160) {
      serialLine += c;
    }
  }
}

// =====================================================================
//  Web app link (Wi-Fi): report status, run queued commands
// =====================================================================
String jsonEscape(const String& v) {
  String o;
  for (size_t i = 0; i < v.length(); i++) {
    char c = v[i];
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if (c == '\n') o += "\\n";
    else if ((uint8_t)c >= 0x20) o += c;
  }
  return o;
}

String reportBody(bool withKey) {                    // over MQTT the server key travels inside the report
  uint32_t now = millis();
  String j = "{";
  if (withKey) {
    j += "\"id\":\"" + deviceId + "\",\"key\":\"" + jsonEscape(cfg.key) + "\",";
    // flat numbers first, so a broker dashboard (AIOTA) can chart them
    int oh = firstOfType('O'), gr = firstOfType('G');
    if (oh >= 0 && sensors[oh].seen && sensors[oh].level >= 0) j += "\"overhead_pct\":" + String(sensors[oh].level, 1) + ",";
    if (gr >= 0 && sensors[gr].seen && sensors[gr].level >= 0) j += "\"ground_pct\":" + String(sensors[gr].level, 1) + ",";
    j += "\"motor_on\":" + String(motorOn ? 1 : 0) + ",";
  }
  j += "\"fw\":\"" FW_VERSION "\",\"uptime\":" + String(now / 1000UL) + ",\"wifi_rssi\":" + String(WiFi.RSSI()) +
       ",\"wifi_ssid\":\"" + jsonEscape(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : cfg.ssid) + "\",\"wifi_spare\":\"" + jsonEscape(cfg.ssid2) + "\"";
  j += ",\"motor\":{\"on\":" + String(motorOn ? "true" : "false") + ",\"mode\":\"" + (autoPaused ? "PAUSED" : "AUTO") +
       "\",\"reason\":\"" + (motorOn ? String(reasonName(runReason)) : jsonEscape(lastEvent)) + "\",\"fault\":\"" + jsonEscape(faulted ? faultText : "") + "\"" +
       ",\"run_s\":" + String(motorOn ? (long)((now - motorStartAt) / 1000UL) : 0L) +
       ",\"manual_left_s\":" + String(motorOn && runReason == R_MANUAL ? (long)((int32_t)(manualUntil - now) / 1000) : 0L) +
       ",\"pause_left_s\":" + String(autoPaused ? (long)((int32_t)(autoPausedUntil - now) / 1000) : 0L) +
       ",\"start_wait_s\":" + String(!motorOn && pending != R_NONE && now - lastStopAt < cfg.minOffMin * 60000UL ? (long)((cfg.minOffMin * 60000UL - (now - lastStopAt)) / 1000UL) : 0L) +
       ",\"last_event\":\"" + jsonEscape(lastEvent) + "\"}";
  j += ",\"thresholds\":{\"low\":" + String(cfg.ohLow, 0) + ",\"high\":" + String(cfg.ohHigh, 0) + ",\"gmin\":" + String(cfg.gndMin, 0) +
       ",\"maxrun\":" + String(cfg.maxRunMin) + ",\"minoff\":" + String(cfg.minOffMin) + ",\"norise\":" + String(cfg.noRiseMin) +
       (cfg.meterOn ? ",\"vmin\":" + String(cfg.vMin, 0) + ",\"vmax\":" + String(cfg.vMax, 0) + ",\"amax\":" + String(cfg.aMax, 1) + ",\"dryamps\":" + String(cfg.dryAmps, 1) : String("")) + "}";
  if (cfg.meterOn) {                                 // energy meter (0.3.14+)
    j += ",\"meter\":{\"ok\":" + String(meterFresh() ? "true" : "false");
    if (meterFresh()) j += ",\"v\":" + String(meterV, 1) + ",\"a\":" + String(meterA, 3) + ",\"w\":" + String(meterW, 1) +
                           ",\"kwh\":" + String(meterKwh, 3) + ",\"hz\":" + String(meterHz, 1) + ",\"pf\":" + String(meterPf, 2);
    j += ",\"volt_bad\":" + String(voltBad ? "true" : "false") + "}";
  }
  if (cfg.flowOn) j += ",\"flow\":{\"lpm\":" + String(flowLpm, 1) + ",\"litres\":" + String(flowLitres(), 1) + "}";
  j += ",\"sensors\":[";
  bool first = true;
  for (uint8_t i = 0; i < sensorCount; i++) {
    SensorSlot& s = sensors[i];
    if (!s.seen) continue;                         // nothing heard yet: nothing to report
    if (!first) j += ",";
    first = false;
    j += "{\"id\":\"" + s.id + "\",\"type\":\"" + String(s.type) + "\",\"seq\":" + String(s.lastSeq) +
         ",\"level\":" + String(s.level, 1) + ",\"distance_mm\":" + String(s.distanceMm) + ",\"flags\":" + String(s.flags) +
         ",\"rssi\":" + String(s.rssi) + ",\"snr\":" + String(s.snr, 1) +
         (s.battMv >= 0 ? ",\"battery_mv\":" + String(s.battMv) : String("")) +
         (s.downRssi ? ",\"down_rssi\":" + String(s.downRssi) : String("")) +
         ",\"age_s\":" + String(s.seen ? (long)((now - s.lastSeen) / 1000UL) : -1L) +
         ",\"online\":" + (sensorOnline(i) ? "true" : "false") + "}";
  }
  // update over Wi-Fi: what the web app's step tracker shows (downloading / on trial / confirmed)
  j += "],\"ota\":{\"phase\":\"" + String(otaPhase) + "\",\"trial\":" + (otaTrial ? "true" : "false") +
       ",\"confirmed\":" + (otaConfirmedAt ? "true" : "false") + ",\"slot\":\"" + otaSlot + "\"}";
  // event log entries the web app hasn't confirmed yet, oldest first
  j += ",\"events\":[";
  uint8_t sent = 0;
  for (uint8_t i = 0; i < evCount && sent < EVLOG_PER_REPORT; i++) {
    const EvItem& e = evlog[i];
    if (e.n <= evAcked) continue;
    if (sent++) j += ",";
    uint32_t t = evTime(e);
    j += "{\"n\":" + String(e.n) + ",\"text\":\"" + jsonEscape(String(e.text)) + "\"";
    if (t) j += ",\"t\":" + String(t);
    else if (e.boot == bootNo) j += ",\"ago_s\":" + String(millis() / 1000UL - e.up);
    j += "}";
  }
  j += "],\"last_cmd\":" + String(lastCmdId) + ",\"acks\":[";   // lets the web app re-send what never arrived
  for (uint8_t i = 0; i < ackCount; i++) {
    if (i) j += ",";
    j += "{\"id\":" + String(acks[i].id) + ",\"ok\":" + (acks[i].ok ? "true" : "false") + ",\"result\":\"" + jsonEscape(acks[i].result) + "\"}";
  }
  j += "]}";
  return j;
}

// Read one JSON string value starting at the opening quote; handles \" and \\ escapes
String readJsonString(const String& s, int& pos) {
  String v;
  if (pos >= (int)s.length() || s[pos] != '"') return v;
  pos++;
  while (pos < (int)s.length() && s[pos] != '"') {
    char c = s[pos++];
    if (c == '\\' && pos < (int)s.length()) {
      char e = s[pos++];
      v += e == 'n' ? '\n' : e == 't' ? '\t' : e;
    } else v += c;
  }
  pos++;
  return v;
}

void saveLastCmd(uint32_t id) {
  lastCmdId = id;
  prefs.begin("motor", false); prefs.putUInt("lastcmd", id); prefs.end();
}

void runServerCommands(const String& reply) {
  int pos = reply.indexOf("\"commands\"");
  if (pos < 0) return;
  int end = reply.indexOf(']', pos);
  int ran = 0;
  while (true) {
    int idAt = reply.indexOf("\"id\":", pos);
    if (idAt < 0 || (end >= 0 && idAt > end)) break;
    uint32_t id = reply.substring(idAt + 5).toInt();
    int cmdAt = reply.indexOf("\"cmd\":", idAt);
    if (cmdAt < 0) break;
    int q = cmdAt + 6;
    while (q < (int)reply.length() && reply[q] == ' ') q++;
    String cmd = readJsonString(reply, q);
    pos = q;
    end = reply.indexOf(']', pos);                   // a ']' inside a command must not end the list early
    String shown = cmd; shown.toUpperCase();
    String r;
    if (id && id <= lastCmdId) {                     // sent again (the web app missed our reply): don't run it twice
      Serial.printf("[web] #%lu already done\n", (unsigned long)id);
      r = "OK already done";
    } else {
      // Remembered before running: a command that restarts the board (OTA, REBOOT) is not run again afterwards
      if (id) saveLastCmd(id);
      Serial.printf("[web] %s\n", shown.startsWith("SET PASS") || shown.startsWith("SET KEY") || shown.startsWith("SET MQTTPASS") ? "SET ******** (hidden)" : cmd.c_str());
      out.text = ""; out.capture = true;
      handleCommand(cmd);
      out.capture = false;
      if (shown == "RESET YES" && id) saveLastCmd(id);   // the reset cleared it
      r = out.text; int nl = r.indexOf('\n'); if (nl >= 0) r = r.substring(0, nl); r.trim();
    }
    if (ackCount < MAX_ACKS) { acks[ackCount].id = id; acks[ackCount].ok = !r.startsWith("ERR"); acks[ackCount].result = r; ackCount++; }
    ran++;
  }
  if (ran) nextReportIn = 1500;                       // send the results back quickly
}

// What the web app sent back (HTTP reply or MQTT message): report interval and commands to run
void handleServerReply(const String& reply) {
  int at = reply.indexOf("\"interval_s\":");
  if (at >= 0) {
    long iv = reply.substring(at + 13).toInt();
    if (iv >= 3 && iv <= 300) {
      reportEveryMs = iv * 1000UL;
      nextReportIn = reportEveryMs;
      if (iv < 30) fastUntil = millis() + 60000UL;
    }
  }
  at = reply.indexOf("\"events_ok\":");          // the web app stored our log up to this entry
  if (at >= 0) {
    uint32_t ok = reply.substring(at + 12).toInt();
    if (ok > evAcked && ok < evNext) { evAcked = ok; evDirty = true; }
  }
  runServerCommands(reply);
}

// ---------- MQTT ----------
String mqttClientId() {
  if (cfg.mqttId.length()) return cfg.mqttId;
  String id = deviceId; id.toUpperCase();
  return id;
}

String mqttTopic(const char* leaf) {                 // <base>/telemetry (status out) and <base>/cmd (commands in)
  if (cfg.mqttBase.length()) return cfg.mqttBase + "/" + leaf;
  String id = deviceId; id.toUpperCase();
  return String(MQTT_PREFIX "/") + id + "/" + leaf;
}

String mqttStateText(int st) {
  switch (st) {
    case 0:  return "connected";
    case -1: return "not connected yet";
    case -2: return "broker not reachable - check SET MQTT and the Wi-Fi";
    case -3: return "connection lost";
    case -4: return "broker did not answer in time";
    case 2:  return "broker refused this device ID";
    case 4:  return "wrong MQTT user name or password";
    case 5:  return "broker says not authorised - check SET MQTTUSER / SET MQTTPASS";
    default: return "failed (" + String(st) + ")";
  }
}

void mqttRestart() {                                 // broker settings changed: reconnect with the new ones
  if (mqtt.connected()) mqtt.disconnect();
  mqttWasUp = false; lastMqttTry = 0; mqttFails = 0; lastMqttState = 0; acksSent = 0;
  lastHttpCode = 0;
}

void mqttCallback(char* topic, uint8_t* payload, unsigned int len) {
  mqttInbox = "";
  mqttInbox.reserve(len + 1);
  for (unsigned int i = 0; i < len; i++) mqttInbox += (char)payload[i];
}

// Run a command pressed on the broker's own dashboard (no web app command ID, so nothing to report back)
void runDashboardCommand(const char* cmd) {
  Serial.printf("[mqtt] %s\n", cmd);
  handleCommand(String(cmd));
}

void handleMqttMessage(const String& m) {
  if (m.startsWith("{\"error\"") || m.indexOf("\"wlc_badkey\"") >= 0) {
    if (lastHttpCode != 401) logEvent("web app rejected the server key - SET KEY <key>");
    lastHttpCode = 401;
    return;
  }
  // AIOTA dashboard shortcuts: {"command": "relay_on", "params": {}, "ts": "..."}
  if (m.indexOf("\"wlc_") < 0) {                     // not from the web app
    if (m.indexOf("\"relay_on\"") >= 0)  { runDashboardCommand("MOTOR ON");  nextReportIn = 1500; }
    if (m.indexOf("\"relay_off\"") >= 0) { runDashboardCommand("MOTOR OFF"); nextReportIn = 1500; }
    if (m.indexOf("\"reboot\"") >= 0)    runDashboardCommand("REBOOT");
    if (m.indexOf("\"commands\"") < 0) return;       // a broker you run yourself sends the reply bare
  }
  if (m.indexOf("\"interval_s\":") >= 0) {           // the answer to our last report: the web app has it
    uint8_t n = acksSent < ackCount ? acksSent : ackCount;
    for (uint8_t i = n; i < ackCount; i++) acks[i - n] = acks[i];
    ackCount -= n; acksSent = 0;
    if (lastHttpCode != 200) logEvent("web app link OK (MQTT)");
    lastHttpCode = 200;
    lastReportOkAt = millis();
    otaConfirm();
  }
  handleServerReply(m);
}

// Wi-Fi and MQTT can get stuck in odd states (router restarts, a lost DHCP lease). If nothing has reached the web app
// for 10 minutes, restart both, and again every 10 minutes. A refused key can't be fixed this way, so that is left alone.
void linkWatchdog() {
  static uint32_t lastAct = 0;
  if (!cfg.ssid.length() || !cfg.key.length() || !(cfg.mqttHost.length() || cfg.server.length())) return;
  if (lastHttpCode == 401) return;
  uint32_t now = millis();
  uint32_t quiet = now - lastReportOkAt;                // never reported since power-up: counts from power-up
  if (quiet < 10UL * 60000UL || (lastAct && now - lastAct < 10UL * 60000UL)) return;
  lastAct = now | 1;
  logEvent("no contact with the web app for " + String(quiet / 60000UL) + " min - restarting Wi-Fi and MQTT");
  if (mqtt.connected()) mqtt.disconnect();
  startWifi();
}

void handleMqtt() {
  if (!cfg.mqttHost.length() || !cfg.key.length() || WiFi.status() != WL_CONNECTED) return;
  if (!mqtt.connected()) {
    if (mqttWasUp) { mqttWasUp = false; logEvent("MQTT broker connection lost"); }
    uint32_t wait = mqttFails == 0 ? 2000UL : mqttFails == 1 ? 5000UL : mqttFails == 2 ? 10000UL : MQTT_RETRY_MS;
    if (lastMqttTry && millis() - lastMqttTry < wait) return;
    lastMqttTry = millis() | 1;

    int colon = cfg.mqttHost.lastIndexOf(':');
    long port = colon > 0 ? cfg.mqttHost.substring(colon + 1).toInt() : 1883;
    if (port < 1 || port > 65535) port = 1883;
    mqttHostBuf = colon > 0 ? cfg.mqttHost.substring(0, colon) : cfg.mqttHost;
    if (port == 8883) { mqttSecure.setInsecure(); mqtt.setClient(mqttSecure); }
    else mqtt.setClient(mqttPlain);
    mqtt.setServer(mqttHostBuf.c_str(), (uint16_t)port);
    mqtt.setBufferSize(MQTT_BUFFER);
    mqtt.setKeepAlive(30);
    mqtt.setSocketTimeout(4);
    mqtt.setCallback(mqttCallback);

    String id = mqttClientId();
    // Last Will: if the controller drops off, the broker itself publishes "offline" on the status topic
    String statusTopic = mqttTopic("status");
    bool ok = mqtt.connect(id.c_str(), cfg.mqttUser.length() ? cfg.mqttUser.c_str() : NULL,
                           cfg.mqttUser.length() ? cfg.mqttPass.c_str() : NULL,
                           statusTopic.c_str(), 1, true, "offline");
    if (!ok) {
      int st = mqtt.state();
      if (st != lastMqttState) logEvent("MQTT: " + mqttStateText(st));
      lastMqttState = st;
      lastHttpCode = st;
      if (mqttFails < 250) mqttFails++;
      return;
    }
    mqttFails = 0;
    mqtt.subscribe(mqttTopic("cmd").c_str(), 1);
    mqtt.publish(statusTopic.c_str(), "online", true);
    mqttWasUp = true; lastMqttState = 0;
    logEvent("MQTT broker connected: " + cfg.mqttHost);
    lastReport = millis(); nextReportIn = 500;       // say hello straight away
  }
  mqtt.loop();
  if (mqttInbox.length()) {
    String m = mqttInbox; mqttInbox = "";
    handleMqttMessage(m);
  }
}

void reportToServer() {
  if (!cfg.key.length() || WiFi.status() != WL_CONNECTED) return;
  if (cfg.mqttHost.length()) {                       // MQTT: publish; the answer arrives on the cmd topic
    if (!mqtt.connected() || millis() - lastReport < nextReportIn) return;
    lastReport = millis();
    nextReportIn = reportEveryMs;
    String body = reportBody(true);
    acksSent = ackCount;
    if (!mqtt.publish(mqttTopic("telemetry").c_str(), body.c_str())) {
      acksSent = 0;
      if (lastHttpCode != -5) logEvent("MQTT report not sent (" + String(body.length()) + " bytes)");
      lastHttpCode = -5;
      // Too big for one packet: the command results are what grows. Drop them so the next report fits
      // (those commands then stay "sent" in the web app instead of blocking every report from now on).
      if (body.length() > MQTT_BUFFER - 200 && ackCount) { ackCount = 0; nextReportIn = 2000; }
    }
    return;
  }
  if (!cfg.server.length()) return;
  if (millis() - lastReport < nextReportIn) return;
  lastReport = millis();
  nextReportIn = reportEveryMs;

  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(4000);
  if (!http.begin(cfg.server + "/api/device/report")) { lastHttpCode = -1; return; }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Id", deviceId);
  http.addHeader("X-Device-Key", cfg.key);
  int code = http.POST(reportBody(false));
  bool changed = code != lastHttpCode;
  lastHttpCode = code;
  if (code == 200) {
    lastReportOkAt = millis();
    ackCount = 0; acksSent = 0;                      // the server has the results now
    String reply = http.getString();
    http.end();
    if (changed) logEvent("web app link OK");
    otaConfirm();
    handleServerReply(reply);
    return;
  }
  http.end();
  if (changed) {
    if (code == 401) logEvent("web app rejected the server key - SET KEY <key>");
    else logEvent("web app not reachable (" + String(code) + ") - check SET SERVER and that the PC is on the same Wi-Fi");
  }
}

// =====================================================================
//  Firmware update over Wi-Fi, with automatic rollback
// =====================================================================
// The Arduino core marks a new firmware "good" at boot unless this says the sketch will decide later.
// We decide later: only once the new firmware has reached the web app (see otaConfirm).
// extern "C": the core declares this hook as a C function. Without it the C++ name doesn't replace the
// core's default (0.3.2 - 0.3.4 had that bug: every update was marked good at once, so no rollback).
extern "C" bool verifyRollbackLater() { return true; }

void otaUpdate(const String& url, const String& md5) {
  pending = R_NONE;
  logEvent("firmware update: downloading " + url.substring(url.lastIndexOf('/') + 1));
  otaPhase = "downloading";
  if (mqtt.connected()) {
    mqtt.publish(mqttTopic("status").c_str(), "updating", true);
    mqtt.publish(mqttTopic("telemetry").c_str(), reportBody(true).c_str());   // the web app shows "Downloading"
    mqtt.loop();
  }
  evSave();
  WiFiClient plain;
  WiFiClientSecure secure;
  bool tls = url.startsWith("https://");
  if (tls) secure.setInsecure();                     // the MD5 from the web app proves the file, not the certificate
  WiFiClient& client = tls ? (WiFiClient&)secure : plain;
  client.setTimeout(20);
  httpUpdate.rebootOnUpdate(false);
  // The download must match the MD5 in the command, or Update refuses it and the old firmware stays
  httpUpdate.setMD5sum(md5);
  httpUpdate.onStart([]() { Serial.println("[ota] writing the new firmware to the spare slot"); });
  httpUpdate.onProgress([](int, int) { esp_task_wdt_reset(); });   // a long download is not a freeze
  t_httpUpdate_return r = httpUpdate.update(client, url, FW_VERSION);
  if (r == HTTP_UPDATE_OK) {
    out.println("OK update installed, restarting");
    logEvent("firmware update installed - restarting (it must reach the web app within 10 min, or the old version comes back)");
    evSave();
    delay(300);
    ESP.restart();
  }
  otaPhase = "";
  if (mqtt.connected()) mqtt.publish(mqttTopic("status").c_str(), "online", true);
  String why = r == HTTP_UPDATE_NO_UPDATES ? String("server had no update") : httpUpdate.getLastErrorString();
  out.printf("ERR update failed: %s\n", why.c_str());
  logEvent("firmware update failed: " + why);
}

const char* otaStateName(esp_ota_img_states_t st) {
  switch (st) {
    case ESP_OTA_IMG_NEW:            return "new";
    case ESP_OTA_IMG_PENDING_VERIFY: return "pending_verify";
    case ESP_OTA_IMG_VALID:          return "valid";
    case ESP_OTA_IMG_INVALID:        return "invalid";
    case ESP_OTA_IMG_ABORTED:        return "aborted";
    default:                         return "undefined";   // flashed by USB: no update history
  }
}

String otaStateNow() {
  esp_ota_img_states_t st;
  const esp_partition_t* running = esp_ota_get_running_partition();
  return running && esp_ota_get_state_partition(running, &st) == ESP_OK ? String(otaStateName(st)) : String("undefined");
}

// The running firmware just came from an update: watch whether it works
void otaCheckTrial() {
  esp_ota_img_states_t st;
  const esp_partition_t* running = esp_ota_get_running_partition();
  otaSlot = running ? String(running->label) : String("?");
  bool known = running && esp_ota_get_state_partition(running, &st) == ESP_OK;
  otaBootState = known ? String(otaStateName(st)) : String("undefined");
  Serial.printf("[ota] running from %s, state at boot: %s\n", otaSlot.c_str(), otaBootState.c_str());
  if (known && st == ESP_OTA_IMG_PENDING_VERIFY) {
    otaTrial = true;
    otaTrialUntil = millis() + OTA_TRIAL_MS;
    logEvent("new firmware on trial (" + otaSlot + "): it must reach the web app within 10 min");
  } else if (known && st != ESP_OTA_IMG_VALID) {
    esp_ota_mark_app_valid_cancel_rollback();      // flashed by USB, or no rollback support: nothing to wait for
  }
}

void otaConfirm() {                                  // called when the web app answers a report
  if (!otaTrial) return;
  otaTrial = false;
  otaConfirmedAt = millis() | 1;
  esp_ota_mark_app_valid_cancel_rollback();
  logEvent("new firmware confirmed (reached the web app)");
}

// "on trial, 412 s left" / "confirmed 30 s after boot" / "none (state at boot: undefined)"
String otaTrialText() {
  if (otaTrial) return "on trial, " + String((long)((int32_t)(otaTrialUntil - millis()) / 1000)) + " s left";
  if (otaConfirmedAt) return "confirmed " + String(otaConfirmedAt / 1000UL) + " s after boot";
  return "none (state at boot: " + otaBootState + ")";
}

void otaTrialTimeout() {
  if (!otaTrial || (int32_t)(millis() - otaTrialUntil) < 0 || motorOn) return;   // never cut a running motor
  logEvent("new firmware never reached the web app - going back to the previous version");
  evSave();
  delay(200);
  esp_ota_mark_app_invalid_rollback_and_reboot();
}

// =====================================================================
//  Setup / loop
// =====================================================================
const char* resetReasonText() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "power on";
    case ESP_RST_SW:       return "restart";
    case ESP_RST_PANIC:    return "crash";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "watchdog";
    case ESP_RST_BROWNOUT: return "supply voltage dip";
    case ESP_RST_EXT:      return "reset button";
    default:               return "reset";
  }
}

// Watchdog: if loop() stops running (a library call that never returns, e.g. the LoRa radio reset by a supply dip in
// the middle of a send), the chip restarts by itself after 15 s. Arduino feeds it before every loop(); the long
// steps (firmware download) feed it themselves. idle_core_mask 0: only our own loop is watched.
void startWatchdog() {
  esp_task_wdt_config_t w = { .timeout_ms = WDT_TIMEOUT_MS, .idle_core_mask = 0, .trigger_panic = true };
  if (esp_task_wdt_reconfigure(&w) != ESP_OK) esp_task_wdt_init(&w);
  enableLoopWDT();
}

void setup() {
  // Relays OFF first thing
  relayWrite(RELAY1_PIN, false);
  relayWrite(RELAY2_PIN, false);
  pinMode(LED_PIN, OUTPUT); digitalWrite(LED_PIN, LOW);

  Serial.begin(115200);
  delay(300);
  startWatchdog();

  deviceId = strlen(DEVICE_ID) ? String(DEVICE_ID) : macDeviceId();
  loadConfig();
  evLoad();
  logEvent(String("controller started (") + resetReasonText() + ", firmware " FW_VERSION ")");
  otaCheckTrial();                                   // just updated over Wi-Fi? then this version is on trial
  // STARTER: after a power cut the starter has usually dropped out already; one STOP press makes sure
  // the controller (which starts with the motor OFF) and the starter agree
  if (cfg.motorType == MOTOR_STARTER) pulseRelay(RELAY2_PIN);
  randomSeed(esp_random());

  loraOk = initLoRa();
  if (!loraOk) Serial.println("LoRa module not found - check wiring and antenna");

  startWifi();
  lastStopAt = millis();          // minimum OFF time also applies after a power cut

  printInfo();
  if (!isConfigured()) printHelp();
  Serial.printf("Motor can start after %u min (minimum OFF time after power-up)\n", cfg.minOffMin);
}

void loop() {
  handleSerial();
  if (loraOk) handleLoRa();
  checkLoRa();
  handleWifi();
  if (wifiRestartAt && millis() - wifiRestartAt > 4000UL) { wifiRestartAt = 0; startWifi(); }
  handleMqtt();
  reportToServer();
  linkWatchdog();
  otaTrialTimeout();
  evTick();

  meterTick();
  flowTick();
  voltageTick();
  if (millis() - lastControl >= 500)    { lastControl = millis();    controlLogic(); }
  if (millis() - lastSchedCheck >= 1000) { lastSchedCheck = millis(); checkSchedules(); }
}
