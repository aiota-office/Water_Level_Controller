/*
  sensor_node.ino  -  Water Level Controller : Sensor Node  (v0.2.0)

  Board   : ESP32 Dev Module (ESP32-WROOM-32E)
  Parts   : SX1278 LoRa 433 MHz (Ra-02) + 433 MHz antenna, HC-SR04 ultrasonic sensor
            (the waterproof SR04M-2 and AJ-SR04M work the same way: the trigger length is tuned automatically)
  Library : "LoRa" by Sandeep Mistry  (Arduino IDE -> Library Manager)

  What it does
    - Measures distance to the water every 30 s (median of 5 readings)
    - Converts distance to water level % using tank height + sensor offset
    - Sends level over LoRa to its motor controller when level changes >= 1 %,
      or every 5 min as a heartbeat; waits for an ACK, retries up to 2 times
    - Shows its details (device ID, sensor type, user ID, motor control ID ...)
      on the Serial Monitor at 115200 baud
    - Technician sets the details over USB with simple text commands (type HELP)
      Settings are saved in flash and survive power cuts.
    - Battery (0.2.0+): SET BATPIN <GPIO 32-39> reads the battery through a resistor divider
      (SET BATDIV <ratio>, 2 for two equal resistors) and sends the voltage with every reading.
      It also sends how well it hears the controller (RSSI of the last ACK).
    - Deep sleep (0.2.0+, for battery power): SET SLEEP ON. Between readings the ESP32 and the LoRa
      module sleep. After power-up or the reset button it stays awake 3 min for USB setup, and any
      USB command keeps it awake 3 min more. Leave it OFF on mains power.

  Wiring (ESP32 GPIO)
    LoRa  SCK 18 | MISO 19 | MOSI 23 | NSS 5 | RST 27 | DIO0 26 | 3.3 V | GND
    HC-SR04   TRIG -> GPIO 33 | ECHO -> GPIO 32 through a divider (2 k in series, 2.2 k to GND: 5 V -> 2.6 V;
              1 k / 2 k gives 3.3 V) | VCC 5 V | GND. Jumper wires must sit firmly on the pins
    SR04M-2   RX (= TRIG) -> GPIO 33 | TX (= ECHO) -> GPIO 32, same divider | 5 V | GND. Mode resistor pad (R19 / R27 by
              board) left EMPTY = pulse mode. Its 2-pin probe plug must be pushed fully into the module
    Battery (optional)  + -> 100k -> GPIO 35 -> 100k -> GND   then SET BATPIN 35, SET BATDIV 2
    Status LED 2 (on-board)
    Never power the LoRa module without its antenna.

  LoRa packet (text, sent to the motor controller)
    L,<networkId>,<deviceId>,<motorCtrlId>,<type G/O>,<seq>,<level x10>,<distance mm>,<flags>,
      <battery mV, -1 = not measured>,<RSSI of the last ACK, 0 = none>      (the last two from 0.2.0)
  ACK expected back
    A,<networkId>,<deviceId>,<seq>[,<next sample interval s>]
  Flags: bit0 = sensor error, bit1 = overflow, bit2 = not calibrated

  Watchdog (0.3.4+): if the program ever stops running (for example the LoRa radio resets in the middle of a send
    and the library waits forever), the sensor restarts by itself within 10 s and carries on measuring.
    USB command TEST WDT freezes it on purpose to prove this; INFO / JSON show the reason of the last restart.
*/

#include <SPI.h>
#include <LoRa.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <esp_system.h>

// ---------- Filled in by the Developer login. Leave "" to use the chip MAC ----------
#define DEVICE_ID   ""
#define FW_VERSION  "0.3.11"

// ---------- Pins ----------
#define LORA_SCK   18
#define LORA_MISO  19
#define LORA_MOSI  23
#define LORA_NSS    5
#define LORA_RST   27
#define LORA_DIO0  26
#define US_TRIG    33
#define US_ECHO    32
#define LED_PIN     2

// ---------- LoRa settings (must match the motor controller) ----------
#define LORA_FREQ    433E6
#define LORA_SF      9
#define LORA_BW      125E3
#define LORA_CR      5        // coding rate 4/5
#define LORA_TX_DBM  10       // keep within the 433 MHz licence-free limit
#define LORA_SYNC    0x12     // private network sync word

// ---------- Timing ----------
const uint32_t DEFAULT_SAMPLE_MS = 1500;                 // measures every 1.5 s (the controller can change it in its ACK)
const uint32_t HEARTBEAT_MS     = 5UL * 60UL * 1000UL;    // a slow sensor (sample 5 s or more) repeats an unchanged level this often
const uint32_t LIVE_BEAT_MS     = 10UL * 1000UL;          // a fast sensor repeats it every 10 s, so "last heard" stays fresh
const uint32_t ACK_WAIT_MS      = 800;
const uint32_t WDT_TIMEOUT_MS   = 10000;                 // watchdog: restart if loop() hasn't run for 10 s
const uint8_t  MAX_RETRIES      = 2;
const float    SEND_DELTA_PCT   = 0.5f;                  // a level change this big is sent at once (about every 1.5 s while the water moves)
const uint32_t AWAKE_MS         = 3UL * 60UL * 1000UL;   // deep sleep: stay awake this long after power-up / USB use

// ---------- ultrasonic limits ----------
const float DEFAULT_MIN_CM = 20.0f;   // safe for both: the SR04M-2 / AJ-SR04M have a 20-25 cm blind zone; SET MINCM lowers it for a short test tank (HC-SR04 reads from about 3 cm)
const float MAX_CM = 600.0f;

// ---------- Flags ----------
const uint8_t FLAG_SENSOR_ERR = 0x01;
const uint8_t FLAG_OVERFLOW   = 0x02;
const uint8_t FLAG_NO_CALIB   = 0x04;

// ---------- Saved configuration ----------
struct Config {
  uint8_t  sensorType;     // 0 = not set, 1 = GROUND, 2 = OVERHEAD
  String   userId;
  String   motorId;
  float    tankHeightCm;   // inside height from bottom to the full (100 %) level
  float    offsetCm;       // gap from sensor face to the full (100 %) level
  float    minCm;          // closest distance that counts as a reading (blind zone)
  float    scale;          // calibration: true distance = measured x scale + trim (set from a water calibration in the web app)
  float    trim;           // cm
  uint16_t networkId;
  uint8_t  batPin;         // battery divider on this GPIO (32-39), 0 = no battery measurement
  float    batDiv;         // battery voltage / pin voltage (2.0 for two equal resistors)
  bool     sleepOn;        // deep sleep between readings (battery power)
} cfg;

Preferences prefs;
String   deviceId;

// ---------- Runtime state ----------
// RTC_DATA_ATTR: kept through deep sleep (cleared by a power cut, like normal memory)
RTC_DATA_ATTR uint32_t sampleMs      = DEFAULT_SAMPLE_MS;
RTC_DATA_ATTR uint64_t clockBaseMs   = 0;        // time spent before this wake-up (millis() restarts at 0)
RTC_DATA_ATTR uint64_t lastSendAt    = 0;        // on the nowMs() clock
RTC_DATA_ATTR float    lastSentLevel = -100;     // -100 = nothing sent yet
RTC_DATA_ATTR uint8_t  lastSentFlags = 0xFF;
RTC_DATA_ATTR uint16_t seqNo         = 0;
RTC_DATA_ATTR int      lastAckRssi   = 0;
RTC_DATA_ATTR bool     lastAckOk     = false;
RTC_DATA_ATTR uint32_t wakeups       = 0;
uint32_t nextSampleAt   = 0;
uint32_t awakeUntil     = 0;                     // deep sleep: not before this (millis)
uint32_t quietUntil     = 0;                     // after a USB command: no measuring or sending until then, so the next command is answered at once
uint32_t sendBackoffUntil = 0;                   // after a send nobody acknowledged (controller off or away): wait before trying again
float    lastDistCm     = -1;
float    lastLevelPct   = -1;
uint8_t  lastFlags      = 0;
int      lastBattMv     = -1;
bool     loraOk         = false;
bool     timerWake      = false;
String   serialLine;

uint64_t nowMs() { return clockBaseMs + millis(); }   // keeps running through deep sleep

// =====================================================================
//  Helpers
// =====================================================================
String macDeviceId() {
  uint64_t mac = ESP.getEfuseMac();
  char buf[16];
  snprintf(buf, sizeof(buf), "SN-%02X%02X%02X",
           (uint8_t)(mac >> 24), (uint8_t)(mac >> 32), (uint8_t)(mac >> 40));
  return String(buf);
}

const char* typeName(uint8_t t) {
  return t == 1 ? "GROUND" : (t == 2 ? "OVERHEAD" : (t == 3 ? "OTHER" : "NOT SET"));
}

char typeChar(uint8_t t) {
  return t == 1 ? 'G' : (t == 2 ? 'O' : (t == 3 ? 'X' : '-'));
}

bool isConfigured() {
  return cfg.sensorType != 0 && cfg.userId.length() && cfg.motorId.length() && cfg.tankHeightCm > 0;
}

void blink(uint8_t times, uint16_t onMs) {
  for (uint8_t i = 0; i < times; i++) {
    digitalWrite(LED_PIN, HIGH); delay(onMs);
    digitalWrite(LED_PIN, LOW);  if (i + 1 < times) delay(onMs);
  }
}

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

// =====================================================================
//  Configuration in flash
// =====================================================================
void loadConfig() {
  prefs.begin("sensor", true);
  cfg.sensorType   = prefs.getUChar("type", 0);
  cfg.userId       = prefs.getString("user", "");
  cfg.motorId      = prefs.getString("motor", "");
  cfg.tankHeightCm = prefs.getFloat("height", 0);
  cfg.offsetCm     = prefs.getFloat("offset", 25);
  cfg.minCm        = prefs.getFloat("mincm", DEFAULT_MIN_CM);
  cfg.scale        = prefs.getFloat("scale", 1.0f);
  cfg.trim         = prefs.getFloat("trim", 0.0f);
  cfg.networkId    = prefs.getUShort("net", 1);
  cfg.batPin       = prefs.getUChar("batpin", 0);
  cfg.batDiv       = prefs.getFloat("batdiv", 2.0f);
  cfg.sleepOn      = prefs.getBool("sleep", false);
  prefs.end();
}

void saveConfig() {
  prefs.begin("sensor", false);
  prefs.putUChar("type", cfg.sensorType);
  prefs.putString("user", cfg.userId);
  prefs.putString("motor", cfg.motorId);
  prefs.putFloat("height", cfg.tankHeightCm);
  prefs.putFloat("offset", cfg.offsetCm);
  prefs.putFloat("mincm", cfg.minCm);
  prefs.putFloat("scale", cfg.scale);
  prefs.putFloat("trim", cfg.trim);
  prefs.putUShort("net", cfg.networkId);
  prefs.putUChar("batpin", cfg.batPin);
  prefs.putFloat("batdiv", cfg.batDiv);
  prefs.putBool("sleep", cfg.sleepOn);
  prefs.end();
}

void clearConfig() {
  prefs.begin("sensor", false);
  prefs.clear();
  prefs.end();
  loadConfig();
}

// =====================================================================
//  Ultrasonic measurement (HC-SR04; SR04M-2 and AJ-SR04M compatible pulse mode)
// =====================================================================
// Why the last measurement's pings failed (shown by READ, INFO and JSON, so the technician knows what to fix)
uint8_t usNoEcho = 0, usTooClose = 0, usTooFar = 0, usPings = 0;
float   usCloseCm = -1;

// Trigger length this module answers to. HC-SR04 needs >= 10 us, some SR04M-2 boards ignore 20 us; tuneTrigger() picks
// the length that gives real echoes, at start-up and whenever readings keep failing (0.3.7+).
uint16_t trigUs = 100;
uint8_t  usAnswer = 0;           // last tune: 2 = real echoes, 1 = the module answers but hears no echo, 0 = no answer at all

// One ping: trigger for w us, then time the ECHO pulse. Only a pulse that starts AFTER the trigger has ended is an echo
// (pulseIn() skips anything already high at that moment). Blips on the ECHO wire during the trigger are not distances:
// 0.3.7 / 0.3.8 timed them and showed fake 6-9 cm readings that changed with the trigger length.
// Returns the echo pulse length in us, 0 = no pulse. Waterproof modules answer "nothing found" with a ~52 ms pulse.
uint32_t pingRaw(uint16_t w) {
  digitalWrite(US_TRIG, LOW);  delayMicroseconds(4);
  digitalWrite(US_TRIG, HIGH); delayMicroseconds(w);
  digitalWrite(US_TRIG, LOW);
  return (uint32_t)pulseIn(US_ECHO, HIGH, 70000UL);
}

// Try trigger lengths from 20 us to 2 ms, 8 pings each, and keep the one with the most REAL echoes (the same distance
// again and again, within 10 %). A reply shorter than 150 us is electrical noise from the trigger wire, not the module.
// Returns 2 = real echoes, 1 = the module answers ("nothing found" pulses) but no echo is heard, 0 = no answer at all.
const uint8_t TUNE_PINGS = 8;
uint8_t tuneTrigger(bool verbose) {
  const uint16_t ws[] = {20, 50, 100, 200, 500, 1000, 2000};
  int bestReal = 0, bestAny = 0; int pickReal = -1, pickAny = -1;
  for (uint8_t i = 0; i < sizeof(ws) / sizeof(ws[0]); i++) {
    float v[TUNE_PINGS]; int nv = 0, any = 0;
    for (uint8_t k = 0; k < TUNE_PINGS; k++) {
      feedLoopWDT();
      uint32_t us = pingRaw(ws[i]);
      float cm = us * 0.0343f / 2.0f;
      if (us >= 150) any++;                                      // shorter = noise
      if (us >= 150 && cm >= 3.0f && cm <= MAX_CM) v[nv++] = cm;
      delay(60);
    }
    for (int x = 0; x < nv - 1; x++) for (int y = x + 1; y < nv; y++) if (v[y] < v[x]) { float t = v[x]; v[x] = v[y]; v[y] = t; }
    float med = nv ? v[nv / 2] : -1; int real = 0;
    for (int x = 0; x < nv; x++) if (fabsf(v[x] - med) <= (med < 20.0f ? 2.0f : med * 0.10f)) real++;   // the same distance each time
    if (verbose) {
      if (real) Serial.printf("  2. trigger %4u us: %d/%d replies, %d/%d real echoes (%.1f cm)\n", ws[i], any, TUNE_PINGS, real, TUNE_PINGS, med);
      else      Serial.printf("  2. trigger %4u us: %d/%d replies, %d/%d real echoes\n", ws[i], any, TUNE_PINGS, real, TUNE_PINGS);
    }
    if (real > bestReal) { bestReal = real; pickReal = i; }      // the first length with the most echoes wins ties
    if (any > bestAny)   { bestAny = any;   pickAny = i; }
  }
  bool realOk = bestReal >= TUNE_PINGS / 2;                       // at least half of the pings must be real echoes
  int pick = realOk ? pickReal : (bestAny >= TUNE_PINGS / 2 ? pickAny : -1);
  if (pick >= 0) trigUs = ws[pick];
  usAnswer = realOk ? 2 : (bestAny >= TUNE_PINGS / 2 ? 1 : 0);
  return usAnswer;
}

float readOnceCm() {
  usPings++;
  uint32_t us = pingRaw(trigUs);
  if (us == 0) { usNoEcho++; return -1; }               // no echo pulse at all: wiring, probe cable, power
  float cm = us * 0.0343f / 2.0f;                       // speed of sound ~343 m/s
  if (cm < cfg.minCm) { usTooClose++; usCloseCm = cm; return -1; }   // something inside the blind zone
  if (cm > MAX_CM) { usTooFar++; return -1; }
  return cm;
}

const char* usProblem() {
  if (usPings == 0 || (usNoEcho + usTooClose + usTooFar) * 2 < usPings) return "";
  if (usTooFar > 0 && usNoEcho + usTooFar + 1 >= usPings) return "nothing found in range: aim at the water or a flat board 25 cm - 4 m away; if a board at 50 cm also reads nothing, the probe hears no echo (check its plug / cable, or replace it)";
  if (usNoEcho >= usTooClose && usNoEcho >= usTooFar) return "no echo (nothing flat in front of it, or check TRIG/ECHO wires, 5 V, probe cable)";
  if (usTooClose >= usTooFar) {
    static char msg[72];
    snprintf(msg, sizeof(msg), "something closer than %.0f cm (blind zone; SET MINCM lowers it)", cfg.minCm);
    return msg;
  }
  return "nothing within 6 m (pointing at open air?)";
}

// Distance in cm (calibrated), or -1. Seven pings; the lowest and highest are thrown away and the middle ones averaged,
// so one stray echo (a ripple, the tank wall) can't move the result; then the calibration (scale and trim) is applied.
// Small changes are smoothed (half old, half new) so the number doesn't flicker; a change of 1 cm or more is shown at once.
// PROBE (0.3.5+): what is really on the ECHO wire? For a module that only says "no echo".
//  1. ECHO idle level   - a module in serial (UART) mode keeps its TX = ECHO wire HIGH
//  2. trigger lengths   - some modules need a longer trigger pulse
//  3. serial data       - SR04M-2 / AJ-SR04M in UART mode send 0xFF <hi> <lo> <sum> (mm) at 9600 baud,
//                         by themselves (auto mode) or when 0x01 is sent to them on RX (= our TRIG wire)
// Highest voltage seen on the ECHO pin (GPIO 32 is an ADC pin) during one ping with a w us trigger.
// The ESP32 reads a "high" above 2.475 V; 3 V or more is comfortable. Returns mV, or 0 when nothing came.
uint32_t echoHighMv(uint16_t w) {
  digitalWrite(US_TRIG, LOW); delayMicroseconds(4);
  digitalWrite(US_TRIG, HIGH); delayMicroseconds(w); digitalWrite(US_TRIG, LOW);
  uint32_t t0 = micros(), best = 0;
  while (micros() - t0 < 12000UL) {                       // the reply starts within a few ms, "nothing found" lasts ~52 ms
    uint32_t mv = analogReadMilliVolts(US_ECHO);
    if (mv > best) best = mv;
    if (best > 1500 && micros() - t0 > 4000UL) break;     // seen enough
    delayMicroseconds(150);
  }
  pinMode(US_ECHO, INPUT);                                // back to a plain digital input
  return best;
}

// LIVE: for 15 s print what the module does with every ping, so a board can be moved in front of the probe and the
// readings watched: raw echo length, the distance, and the voltage on the ECHO wire.
void liveTest() {
  Serial.println("LIVE: move a flat board in front of the probe (30-150 cm). 15 s, about 7 lines a second");
  uint32_t t0 = millis(); int n = 0, real = 0, nothing = 0, none = 0; float lo = 1e9, hi = -1;
  while (millis() - t0 < 15000) {
    feedLoopWDT();
    uint32_t us = pingRaw(trigUs);
    float cm = us * 0.0343f / 2.0f;
    n++;
    if (!us)                    { none++;    Serial.println("LIVE  no pulse at all"); }
    else if (cm > MAX_CM)       { nothing++; Serial.printf("LIVE  %6lu us  module says: nothing found\n", (unsigned long)us); }
    else                        { real++; if (cm < lo) lo = cm; if (cm > hi) hi = cm; Serial.printf("LIVE  %6lu us  = %.1f cm\n", (unsigned long)us, cm); }
    delay(100);
  }
  if (real) Serial.printf("OK LIVE: %d pings, %d real echoes (%.1f to %.1f cm), %d nothing-found, %d no pulse\n", n, real, lo, hi, nothing, none);
  else      Serial.printf("OK LIVE: %d pings and NOT ONE real echo (%d nothing-found, %d no pulse): the probe hears nothing from where you held the board\n", n, nothing, none);
}

void probeTest() {
  Serial.println("PROBE: ultrasonic module on TRIG/RX = GPIO 33, ECHO/TX = GPIO 32");
  pinMode(US_ECHO, INPUT);
  digitalWrite(US_TRIG, LOW);
  delay(100);
  int highs = 0, n = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < 150) { highs += digitalRead(US_ECHO); n++; delayMicroseconds(300); }
  int idlePct = n ? highs * 100 / n : 0;
  Serial.printf("  1. ECHO wire at rest: HIGH %d %% of the time%s\n", idlePct,
                idlePct > 90 ? "  <- held HIGH: typical of serial (UART) mode" : idlePct < 5 ? "  (LOW: normal for TRIG/ECHO mode)" : "  (changing: data or noise on it)");

  // 1b. Is the ECHO wire connected to anything? With the ESP32's own pull-up switched on: the 2.2 k to GND (or the module's
  // TX, idle low) holds the pin LOW; a pin that is not connected stays HIGH (and picks up noise from the trigger wire).
  pinMode(US_ECHO, INPUT_PULLUP); delay(30);
  int puHigh = 0; for (int i = 0; i < 20; i++) { puHigh += digitalRead(US_ECHO); delay(2); }
  uint32_t puMv = analogReadMilliVolts(US_ECHO);
  pinMode(US_ECHO, INPUT);
  bool floating = puHigh >= 15;
  Serial.printf("  1b. ECHO wire with the ESP32 pull-up on: %s (%lu mV) %s\n", floating ? "HIGH" : "LOW", (unsigned long)puMv,
                floating ? "<- NOTHING pulls it down: GPIO 32 is not connected to the divider / module (check the 2 k from TX and the 2.2 k to GND)"
                         : "(connected: pulled down by the divider or the module)");

  uint8_t tuned = tuneTrigger(true);
  bool anyEcho = tuned > 0;
  Serial.printf("  -> using a %u us trigger from now on\n", trigUs);
  uint32_t mv = echoHighMv(200);
  if (!mv) Serial.println("  2b. ECHO voltage: nothing measured (module did not answer)");
  else Serial.printf("  2b. ECHO high level at the ESP32 pin: %lu mV  %s\n", (unsigned long)mv,
                     mv >= 2900 ? "(good: comfortably above the 2475 mV the ESP32 needs)"
                     : mv >= 2475 ? "(just OK: borderline, a little less supply would lose pulses; use the 3.3 V divider 2.2k / 2k+2.2k)"
                     : "(TOO LOW: the ESP32 can miss pulses. Use a divider with less loss: 1k from TX to GPIO 32 and 2k to GND, or power the module from 3.3 V)");

  // 3. serial: listen 400 ms (auto mode), then send 0x01 and listen again (on-request mode)
  int got = 0, frames = 0; float uartCm = -1;
  uint8_t buf[64];
  for (uint8_t phase = 0; phase < 2; phase++) {
    Serial2.begin(9600, SERIAL_8N1, US_ECHO, US_TRIG);
    delay(20);
    while (Serial2.available()) Serial2.read();
    if (phase == 1) { Serial2.write((uint8_t)0x01); Serial2.flush(); }
    uint32_t t1 = millis(); int k = 0;
    while (millis() - t1 < 400) { while (Serial2.available() && k < 64) buf[k++] = Serial2.read(); delay(2); }
    Serial2.end();
    got += k;
    for (int i = 0; i + 3 < k; i++) {
      if (buf[i] == 0xFF && ((buf[i] + buf[i + 1] + buf[i + 2]) & 0xFF) == buf[i + 3]) {
        frames++; uartCm = ((buf[i + 1] << 8) | buf[i + 2]) / 10.0f;
      }
    }
    if (k) {
      Serial.printf("  3. serial %s: %d bytes:", phase ? "after asking (0x01)" : "by itself", k);
      for (int i = 0; i < k && i < 12; i++) Serial.printf(" %02X", buf[i]);
      Serial.println();
    } else Serial.printf("  3. serial %s: nothing\n", phase ? "after asking (0x01)" : "by itself");
  }
  pinMode(US_TRIG, OUTPUT); digitalWrite(US_TRIG, LOW);
  pinMode(US_ECHO, INPUT);

  if (floating)         Serial.println("OK PROBE: the ECHO wire is NOT CONNECTED. Fix this first: module TX -> 2 k -> GPIO 32, and 2.2 k from GPIO 32 to GND (the 2k and 2.2k must meet at the GPIO 32 pin). Then run PROBE again");
  else if (tuned == 2)  Serial.printf("OK PROBE: working - real echoes with a %u us trigger\n", trigUs);
  else if (anyEcho)     Serial.println("OK PROBE: the module answers every trigger but its probe hears NO echo. With a flat board 30-100 cm in front: check the probe plug and cable, listen for ticking at the probe; if still nothing, the probe or module is faulty");
  else if (frames)      Serial.printf("OK PROBE: the module is in SERIAL mode (it reads %.1f cm). Remove the mode resistor (R19) for TRIG/ECHO mode, or ask for serial-mode support\n", uartCm);
  else if (got)         Serial.println("OK PROBE: data arrives on ECHO but not in the expected form - check the module type and its mode resistor (R19)");
  else if (idlePct > 90) Serial.println("OK PROBE: ECHO is stuck HIGH and no data comes - check the divider (2k from ECHO/TX to GPIO 32, 2.2k from GPIO 32 to GND) and the mode resistor");
  else                  Serial.println("OK PROBE: nothing comes back at all - check 5 V and GND at the module, RX/Trig to GPIO 33, TX/Echo via the divider to GPIO 32, and the probe plug");
}

float smoothCm = -1;
float readMedianCm() {
  usNoEcho = usTooClose = usTooFar = usPings = 0; usCloseCm = -1;
  float v[7]; int n = 0;
  for (int i = 0; i < 7; i++) {
    float d = readOnceCm();
    if (d > 0) v[n++] = d;
    delay(60);                                           // waterproof probes (AJ-SR04M, SR04M-2) need ~60 ms to stop ringing
  }
  if (n < 4) { smoothCm = -1; return -1; }              // too many bad readings
  for (int i = 0; i < n - 1; i++)                       // small sort
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  int lo = n / 2 - 1, hi = n / 2 + 1;                   // the middle three (or the middle two of an even count)
  if (n % 2 == 0) { lo = n / 2 - 1; hi = n / 2; }
  float sum = 0; for (int i = lo; i <= hi; i++) sum += v[i];
  float d = sum / (hi - lo + 1) * cfg.scale + cfg.trim;
  if (d <= 0) { smoothCm = -1; return -1; }
  smoothCm = (smoothCm > 0 && fabsf(d - smoothCm) < 1.0f) ? 0.5f * smoothCm + 0.5f * d : d;
  return smoothCm;
}

// Returns level %, sets flags
float computeLevel(float distCm, uint8_t& flags) {
  flags = 0;
  if (distCm < 0)           { flags |= FLAG_SENSOR_ERR; return -1; }
  if (cfg.tankHeightCm <= 0) { flags |= FLAG_NO_CALIB;  return -1; }
  float waterCm = cfg.tankHeightCm - (distCm - cfg.offsetCm);
  float pct = waterCm / cfg.tankHeightCm * 100.0f;
  if (pct > 102.0f) flags |= FLAG_OVERFLOW;
  if (pct > 100.0f) pct = 100.0f;
  if (pct < 0.0f)   pct = 0.0f;
  return pct;
}

// =====================================================================
//  Battery
// =====================================================================
int readBatteryMv() {                                  // -1 = not measured
  if (!cfg.batPin) return -1;
  uint32_t sum = 0;
  for (int i = 0; i < 8; i++) { sum += analogReadMilliVolts(cfg.batPin); delay(2); }
  return (int)lroundf(sum / 8.0f * cfg.batDiv);
}

// Rough charge of one Li-ion cell from its voltage (resting, 3.3 V empty .. 4.2 V full)
int batteryPct(int mv) {
  if (mv < 0) return -1;
  float p = (mv - 3300) / 9.0f;
  return p < 0 ? 0 : p > 100 ? 100 : (int)lroundf(p);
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

bool waitForAck(uint16_t seq) {
  uint32_t t0 = millis();
  while (millis() - t0 < ACK_WAIT_MS) {
    if (Serial.available()) return false;                 // a USB command is waiting: answer it first
    int size = LoRa.parsePacket();
    if (size > 0) {
      String msg;
      while (LoRa.available()) msg += (char)LoRa.read();
      String p[6];
      int n = splitCsv(msg, p, 6);
      if (n >= 4 && p[0] == "A" &&
          (uint16_t)p[1].toInt() == cfg.networkId &&
          p[2] == deviceId &&
          (uint16_t)p[3].toInt() == seq) {
        lastAckRssi = LoRa.packetRssi();
        if (n >= 6) {                                     // controller 0.3.11+: interval in milliseconds
          long ms = p[5].toInt();
          if (ms >= 1000 && ms <= 600000) sampleMs = (uint32_t)ms;
        } else if (n >= 5) {                              // older controller: interval in seconds
          long s = p[4].toInt();
          if (s >= 5 && s <= 600) sampleMs = (uint32_t)s * 1000UL;
        }
        return true;
      }
    }
    delay(2);
  }
  return false;
}

bool sendLevel(float levelPct, float distCm, uint8_t flags) {
  seqNo++;
  char pkt[112];
  snprintf(pkt, sizeof(pkt), "L,%u,%s,%s,%c,%u,%d,%d,%u,%d,%d",
           cfg.networkId, deviceId.c_str(), cfg.motorId.c_str(),
           typeChar(cfg.sensorType), seqNo,
           levelPct < 0 ? -1 : (int)lroundf(levelPct * 10),
           distCm   < 0 ? -1 : (int)lroundf(distCm * 10),
           flags, lastBattMv, lastAckOk ? lastAckRssi : 0);

  for (uint8_t attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    LoRa.beginPacket();
    LoRa.print(pkt);
    LoRa.endPacket();
    if (waitForAck(seqNo)) return true;
    if (Serial.available()) return false;                 // a USB command is waiting: don't spend seconds on retries
    delay(random(100, 400));                              // random back-off before retry
  }
  return false;
}

// =====================================================================
//  Display (Serial Monitor)
// =====================================================================
void printInfo() {
  Serial.println();
  Serial.println(F("============ SENSOR NODE ============"));
  Serial.printf("Device ID          : %s\n", deviceId.c_str());
  Serial.printf("Sensor type        : %s\n", typeName(cfg.sensorType));
  Serial.printf("User ID            : %s\n", cfg.userId.length()  ? cfg.userId.c_str()  : "NOT SET");
  Serial.printf("Motor control ID   : %s\n", cfg.motorId.length() ? cfg.motorId.c_str() : "NOT SET");
  Serial.println(F("-------------------------------------"));
  Serial.printf("Tank height        : %.1f cm\n", cfg.tankHeightCm);
  Serial.printf("Sensor offset      : %.1f cm\n", cfg.offsetCm);
  Serial.printf("Closest reading    : %.1f cm (blind zone)\n", cfg.minCm);
  Serial.printf("Calibration        : x %.4f %+.2f cm\n", cfg.scale, cfg.trim);
  Serial.printf("Ultrasonic         : %u us trigger, %s\n", trigUs,
                usAnswer == 2 ? "real echoes" : usAnswer == 1 ? "module answers but the probe hears NO echo (check probe)" : "module not answering (check wiring / power)");
  Serial.printf("Network ID         : %u\n", cfg.networkId);
  Serial.printf("Sample interval    : %.1f s\n", sampleMs / 1000.0f);
  Serial.printf("Firmware           : %s\n", FW_VERSION);
  Serial.printf("Last restart       : %s\n", resetText());
  if (cfg.batPin) Serial.printf("Battery            : GPIO %u x %.2f = %d mV (about %d %%)\n", cfg.batPin, cfg.batDiv,
                                lastBattMv, batteryPct(lastBattMv));
  else            Serial.println(F("Battery            : not measured (SET BATPIN <32-39>)"));
  Serial.printf("Deep sleep         : %s\n", cfg.sleepOn ? "ON (sleeps between readings)" : "OFF");
  Serial.println(F("-------------------------------------"));
  if (lastDistCm > 0) Serial.printf("Distance           : %.1f cm\n", lastDistCm);
  else                Serial.println(F("Distance           : --"));
  if (lastLevelPct >= 0) Serial.printf("Water level        : %.1f %%\n", lastLevelPct);
  else                   Serial.println(F("Water level        : --"));
  if (*usProblem()) Serial.printf("Ultrasonic problem : %s\n", usProblem());
  Serial.printf("LoRa radio         : %s\n", loraOk ? "OK" : "NOT FOUND");
  if (lastAckOk) Serial.printf("Last ACK           : OK (RSSI %d dBm)\n", lastAckRssi);
  else           Serial.println(F("Last ACK           : none"));
  Serial.printf("Status             : %s\n", isConfigured() ? "CONFIGURED" : "NOT CONFIGURED - type HELP");
  Serial.println(F("====================================="));
}

// One JSON line for the web app (Web Serial)
void printJson() {
  Serial.printf("{\"device\":\"sensor\",\"deviceId\":\"%s\",\"sensorType\":\"%s\",\"userId\":\"%s\","
                "\"motorCtrlId\":\"%s\",\"tankHeightCm\":%.1f,\"offsetCm\":%.1f,\"networkId\":%u,"
                "\"distanceCm\":%.1f,\"levelPct\":%.1f,\"flags\":%u,\"lastAckRssi\":%d,"
                "\"configured\":%s,\"fw\":\"%s\",\"us\":{\"pings\":%u,\"noEcho\":%u,\"tooClose\":%u,"
                "\"tooFar\":%u,\"closeCm\":%.1f},\"battery\":{\"pin\":%u,\"div\":%.2f,\"mv\":%d,\"pct\":%d},"
                "\"minCm\":%.1f,\"scale\":%.4f,\"trim\":%.2f,\"reset\":\"%s\",\"trigUs\":%u,\"usAnswer\":%u,\"sleep\":%s}\n",
                deviceId.c_str(), typeName(cfg.sensorType), cfg.userId.c_str(),
                cfg.motorId.c_str(), cfg.tankHeightCm, cfg.offsetCm, cfg.networkId,
                lastDistCm, lastLevelPct, lastFlags, lastAckOk ? lastAckRssi : 0,
                isConfigured() ? "true" : "false", FW_VERSION, usPings, usNoEcho, usTooClose, usTooFar, usCloseCm,
                cfg.batPin, cfg.batDiv, lastBattMv, batteryPct(lastBattMv), cfg.minCm, cfg.scale, cfg.trim, resetText(), trigUs, usAnswer, cfg.sleepOn ? "true" : "false");
}

void printHelp() {
  Serial.println(F("\nCommands (Serial Monitor, 115200 baud, Newline):"));
  Serial.println(F("  INFO                     show device details"));
  Serial.println(F("  JSON                     details as one JSON line (for the web app)"));
  Serial.println(F("  SET TYPE GROUND|OVERHEAD|OTHER sensor type"));
  Serial.println(F("  SET USER <id>            user ID"));
  Serial.println(F("  SET MOTOR <id>           motor control ID"));
  Serial.println(F("  SET HEIGHT <cm>          tank height (bottom to full level)"));
  Serial.println(F("  SET OFFSET <cm>          sensor face to full level (0 if the sensor sits at the full line)"));
  Serial.println(F("  SET MINCM <3-50>         closest distance it reads (blind zone: about 3 for the HC-SR04, 20 for the SR04M-2)"));
  Serial.println(F("  SET SCALE <0.5-2>        calibration factor (set by the web app's water calibration; 1 = none)"));
  Serial.println(F("  SET TRIM <-30..30>       calibration shift in cm (0 = none)"));
  Serial.println(F("  SET NET <1-65535>        home network ID"));
  Serial.println(F("  SET BATPIN <32-39> | OFF  battery divider pin"));
  Serial.println(F("  SET BATDIV <ratio>       battery V / pin V (2 for two equal resistors)"));
  Serial.println(F("  SET SLEEP ON | OFF       deep sleep between readings (battery power)"));
  Serial.println(F("  CALIBRATE                empty tank: measures and saves height"));
  Serial.println(F("  READ                     measure now"));
  Serial.println(F("  SEND                     measure and send now"));
  Serial.println(F("  RESET YES                clear all settings"));
  Serial.println(F("  REBOOT                   restart"));
  Serial.println(F("  TEST WDT                 freeze on purpose: the watchdog must restart it within 10 s"));
  Serial.println(F("  PROBE                    'no echo'? shows what is really on the ECHO wire and why"));
  Serial.println(F("  LIVE                     15 s of raw echoes: move a board in front of the probe and watch the readings"));
}

// =====================================================================
//  Measurement cycle
// =====================================================================
uint8_t  failRun = 0;            // measurements in a row without a distance
uint32_t lastTuneAt = 0;
void doCycle(bool forceSend) {
  lastDistCm   = readMedianCm();
  if (lastDistCm > 0) failRun = 0;
  else if (++failRun >= 5 && millis() - lastTuneAt > 60000UL) {   // keeps failing: look for a trigger length that works
    lastTuneAt = millis(); failRun = 0;
    uint16_t before = trigUs;
    tuneTrigger(false);
    if (trigUs != before) Serial.printf("[%s] ultrasonic trigger changed to %u us\n", deviceId.c_str(), trigUs);
    lastDistCm = readMedianCm();
  }
  lastLevelPct = computeLevel(lastDistCm, lastFlags);
  lastBattMv   = readBatteryMv();

  Serial.printf("[%s] dist ", deviceId.c_str());
  if (lastDistCm > 0) Serial.printf("%.1f cm", lastDistCm); else Serial.print("ERR");
  Serial.print("  level ");
  if (lastLevelPct >= 0) Serial.printf("%.1f %%", lastLevelPct); else Serial.print("--");
  if (lastFlags & FLAG_OVERFLOW) Serial.print("  OVERFLOW");
  if (lastBattMv >= 0) Serial.printf("  batt %d mV", lastBattMv);

  if (!isConfigured()) { Serial.println("  | not configured, not sent"); return; }
  if (!loraOk)         { Serial.println("  | LoRa not found, not sent"); return; }

  bool changed  = lastSentLevel < -1 || fabsf(lastLevelPct - lastSentLevel) >= SEND_DELTA_PCT;
  bool flagsNew = lastFlags != lastSentFlags;
  bool beatDue  = nowMs() - lastSendAt >= (sampleMs <= 5000 ? LIVE_BEAT_MS : HEARTBEAT_MS);

  if (!(forceSend || changed || flagsNew || beatDue)) { Serial.println("  | no change"); return; }
  if (!forceSend && (int32_t)(millis() - sendBackoffUntil) < 0) { Serial.println("  | waiting for the controller"); return; }

  lastAckOk = sendLevel(lastLevelPct, lastDistCm, lastFlags);
  lastSendAt = nowMs();
  if (lastAckOk) {
    lastSentLevel = lastLevelPct;
    lastSentFlags = lastFlags;
    Serial.printf("  | sent #%u, ACK RSSI %d dBm\n", seqNo, lastAckRssi);
    blink(1, 60);
  } else {
    Serial.printf("  | sent #%u, NO ACK\n", seqNo);
    sendBackoffUntil = millis() + 5000;                   // nobody answered: measure on, but don't spend 3 s retrying every cycle
    blink(3, 80);
  }
}

// =====================================================================
//  USB commands
// =====================================================================
void handleCommand(String line) {
  line.trim();
  if (!line.length()) return;
  String upper = line; upper.toUpperCase();

  if (upper == "HELP")  { printHelp(); return; }
  if (upper == "INFO")  { printInfo(); return; }
  if (upper == "JSON")  { printJson(); return; }
  if (upper == "PROBE") { probeTest(); return; }
  if (upper == "LIVE")  { liveTest(); return; }
  if (upper == "READ")  { lastDistCm = readMedianCm(); lastLevelPct = computeLevel(lastDistCm, lastFlags);
                          Serial.printf("OK dist %.1f cm, level %.1f %%, flags %u, pings %u: %u no echo, %u too close, %u too far%s%s\n",
                                        lastDistCm, lastLevelPct, lastFlags, usPings, usNoEcho, usTooClose, usTooFar,
                                        *usProblem() ? " - " : "", usProblem());
                          return; }
  if (upper == "SEND")  { lastBattMv = readBatteryMv(); doCycle(true); return; }
  if (upper == "REBOOT"){ Serial.println("OK rebooting"); delay(200); ESP.restart(); }
  if (upper == "RESET YES") { clearConfig(); Serial.println("OK settings cleared"); printInfo(); return; }
  if (upper == "CALIBRATE") {
    float d = readMedianCm();
    if (d < 0) { Serial.println("ERR no valid reading"); return; }
    cfg.tankHeightCm = d - cfg.offsetCm;
    if (cfg.tankHeightCm <= 0) { Serial.println("ERR distance smaller than offset"); loadConfig(); return; }
    saveConfig();
    Serial.printf("OK tank height set to %.1f cm (empty distance %.1f cm - offset %.1f cm)\n",
                  cfg.tankHeightCm, d, cfg.offsetCm);
    return;
  }

  if (upper.startsWith("SET ")) {
    int sp = line.indexOf(' ', 4);
    if (sp < 0) { Serial.println("ERR use: SET <KEY> <VALUE>"); return; }
    String key = upper.substring(4, sp);
    String val = line.substring(sp + 1); val.trim();
    String valU = val; valU.toUpperCase();

    if (key == "TYPE") {
      if (valU == "GROUND")        cfg.sensorType = 1;
      else if (valU == "OVERHEAD") cfg.sensorType = 2;
      else if (valU == "OTHER")    cfg.sensorType = 3;
      else { Serial.println("ERR TYPE must be GROUND, OVERHEAD or OTHER"); return; }
    } else if (key == "USER") {
      if (!val.length() || val.length() > 32 || val.indexOf(',') >= 0) { Serial.println("ERR bad user ID"); return; }
      cfg.userId = val;
    } else if (key == "MOTOR") {
      if (!val.length() || val.length() > 24 || val.indexOf(',') >= 0) { Serial.println("ERR bad motor control ID"); return; }
      cfg.motorId = val;
    } else if (key == "HEIGHT") {
      float h = val.toFloat();
      if (h <= 0 || h > 1000) { Serial.println("ERR HEIGHT 1-1000 cm"); return; }
      cfg.tankHeightCm = h;
    } else if (key == "OFFSET") {
      float o = val.toFloat();
      if (o < 0 || o > 300) { Serial.println("ERR OFFSET 0-300 cm"); return; }
      if (o < cfg.minCm) Serial.println("NOTE offset is smaller than the closest reading: fine when the sensor sits at the full line and the water stays further away");
      cfg.offsetCm = o;
    } else if (key == "SCALE") {
      float m = val.toFloat();
      if (m < 0.5f || m > 2.0f) { Serial.println("ERR SCALE 0.5-2"); return; }
      cfg.scale = m;
      smoothCm = -1;
    } else if (key == "TRIM") {
      float m = val.toFloat();
      if (m < -30.0f || m > 30.0f) { Serial.println("ERR TRIM -30 to 30 cm"); return; }
      cfg.trim = m;
      smoothCm = -1;
    } else if (key == "MINCM") {
      float m = val.toFloat();
      if (m < 3 || m > 50) { Serial.println("ERR MINCM 3-50 cm"); return; }
      cfg.minCm = m;
    } else if (key == "NET") {
      long n = val.toInt();
      if (n < 1 || n > 65535) { Serial.println("ERR NET 1-65535"); return; }
      cfg.networkId = (uint16_t)n;
    } else if (key == "BATPIN") {
      long n = val.toInt();
      if (valU == "OFF" || valU == "0") cfg.batPin = 0;
      else if (n < 32 || n > 39 || n == 32 || n == 33) { Serial.println("ERR BATPIN 34-39 (input-only ADC pins; 32/33 drive the ultrasonic sensor) or OFF"); return; }
      else cfg.batPin = (uint8_t)n;
      lastBattMv = readBatteryMv();
    } else if (key == "BATDIV") {
      float d = val.toFloat();
      if (d < 1.0f || d > 10.0f) { Serial.println("ERR BATDIV 1-10"); return; }
      cfg.batDiv = d;
      lastBattMv = readBatteryMv();
    } else if (key == "SLEEP") {
      if (valU == "ON") cfg.sleepOn = true;
      else if (valU == "OFF") cfg.sleepOn = false;
      else { Serial.println("ERR SLEEP ON or OFF"); return; }
      if (cfg.sleepOn) Serial.println("NOTE sleeps once it has been idle on USB for 3 min");
    } else {
      Serial.println("ERR unknown key, type HELP"); return;
    }
    saveConfig();
    lastSentLevel = -100;                        // send fresh data with the new settings
    Serial.printf("OK %s = %s\n", key.c_str(), val.c_str());
    return;
  }

  Serial.println("ERR unknown command, type HELP");
}

const char* resetText() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "power on";
    case ESP_RST_SW:       return "restart";
    case ESP_RST_PANIC:    return "crash";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "watchdog";
    case ESP_RST_BROWNOUT: return "supply voltage dip";
    case ESP_RST_EXT:      return "reset button";
    case ESP_RST_DEEPSLEEP:return "deep sleep wake";
    default:               return "other";
  }
}

void handleSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      String up = serialLine; up.trim(); up.toUpperCase();
      if (up == "TEST WDT") {                          // prove the watchdog restarts a frozen sensor
        serialLine = "";
        Serial.printf("OK freezing on purpose: the watchdog restarts the sensor within %lu s\n", (unsigned long)(WDT_TIMEOUT_MS / 1000));
        Serial.flush();
        while (true) { }
      }
      if (serialLine.length()) {
        quietUntil = millis() + 4000;                   // hold the next measurement back while commands are being typed / sent
        handleCommand(serialLine); serialLine = ""; awakeUntil = millis() + AWAKE_MS;
        quietUntil = millis() + 4000;
      }
    } else if (serialLine.length() < 120) {
      serialLine += c;
    }
  }
}

// =====================================================================
//  Setup / loop
// =====================================================================
// Sleep until the next reading; setup() runs again on waking (state above is kept in RTC memory)
void goToSleep(uint32_t ms) {
  if (loraOk) LoRa.sleep();
  digitalWrite(US_TRIG, LOW);
  digitalWrite(LED_PIN, LOW);
  Serial.flush();
  clockBaseMs += millis() + ms;
  esp_sleep_enable_timer_wakeup((uint64_t)ms * 1000ULL);
  esp_deep_sleep_start();
}

bool canSleep() {
  return cfg.sleepOn && isConfigured() && loraOk && (int32_t)(millis() - awakeUntil) >= 0;
}

// Watchdog: if loop() stops running (a library call that never returns, e.g. the LoRa radio reset by a supply dip in
// the middle of a send), the chip restarts by itself after 10 s. Arduino feeds it before every loop(); the long
// steps (firmware download) feed it themselves. idle_core_mask 0: only our own loop is watched.
void startWatchdog() {
  esp_task_wdt_config_t w = { .timeout_ms = WDT_TIMEOUT_MS, .idle_core_mask = 0, .trigger_panic = true };
  if (esp_task_wdt_reconfigure(&w) != ESP_OK) esp_task_wdt_init(&w);
  enableLoopWDT();
}

void setup() {
  timerWake = esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_TIMER;
  Serial.begin(115200);
  if (!timerWake) delay(300);
  startWatchdog();

  pinMode(LED_PIN, OUTPUT);
  pinMode(US_TRIG, OUTPUT);
  pinMode(US_ECHO, INPUT);
  digitalWrite(US_TRIG, LOW);

  deviceId = strlen(DEVICE_ID) ? String(DEVICE_ID) : macDeviceId();
  loadConfig();
  randomSeed(esp_random());

  loraOk = initLoRa();
  if (!loraOk) Serial.println("LoRa module not found - check wiring and antenna");

  if (timerWake) {                               // woke from deep sleep: measure, send, sleep again
    wakeups++;
    awakeUntil = millis();
    nextSampleAt = millis();
    return;
  }
  awakeUntil = millis() + AWAKE_MS;              // power-up / reset: stay awake for USB setup
  lastBattMv = readBatteryMv();
  tuneTrigger(false);
  printInfo();
  if (!isConfigured()) printHelp();

  nextSampleAt = millis() + 1000;                // first reading after 1 s
}

void loop() {
  handleSerial();

  if ((int32_t)(millis() - nextSampleAt) >= 0 && (int32_t)(millis() - quietUntil) >= 0) {
    uint32_t started = millis();
    doCycle(false);
    uint32_t spread = sampleMs / 10 > 3000 ? 3000 : sampleMs / 10;   // up to 10 % jitter so two nodes don't keep colliding
    int32_t  jitter = spread ? (int32_t)random(-(int32_t)spread, (int32_t)spread) : 0;
    uint32_t waitMs = sampleMs + jitter;
    nextSampleAt = started + waitMs;                               // the period counts from the start of the measurement
    if ((int32_t)(nextSampleAt - millis()) < 0) nextSampleAt = millis();
    if (canSleep()) goToSleep(waitMs);
  }
}
