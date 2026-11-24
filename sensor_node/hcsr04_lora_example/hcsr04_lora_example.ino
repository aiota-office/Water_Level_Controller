/*
  hcsr04_lora_example.ino  -  HC-SR04 ultrasonic sensor + SX1278 LoRa (Ra-02, 433 MHz) on an ESP32   (v1.1.0)

  A small, self-contained sensor node that talks to the Water Level Controller's motor controller
  with the same LoRa packets as sensor_node.ino. Settings are the #defines below.
  It also answers the web app's board check over USB (JSON), so the Developer page can verify the flash.

  Board   : ESP32 Dev Module (ESP32-WROOM-32E)
  Library : "LoRa" by Sandeep Mistry (Arduino IDE -> Library Manager)

  Versions this was built and tested with
    Sketch              1.1.0
    Arduino IDE         2.x   (arduino-cli 1.5.1)
    Board package       "esp32" by Espressif Systems 3.3.12   (board: ESP32 Dev Module)
    LoRa library        0.8.0 (Sandeep Mistry)
    LoRa radio          SX1278 / Ra-02, 433 MHz, SF9, BW 125 kHz, CR 4/5, sync word 0x12
    Packet format       "L" (sensor -> controller) and "A" (ACK), as sensor_node.ino 0.2.x
    Works with          motor controller firmware 0.3.x

  Version history
    1.0.0   first version: HC-SR04 median of 5, level in %, LoRa send with ACK and 2 retries, heartbeat
    1.1.0   answers USB commands while it runs: JSON (the web app's board check), INFO, READ, SEND, REBOOT, HELP

  Wiring (ESP32 GPIO)
    LoRa Ra-02   SCK 18 | MISO 19 | MOSI 23 | NSS 5 | RST 27 | DIO0 26 | 3.3 V | GND   (never without the antenna)
    HC-SR04      VCC 5 V | GND | TRIG 33 | ECHO 32 through a divider:
                 ECHO -> 2 k -> GPIO 32 -> 2.2 k -> GND   (5 V signal -> about 2.6 V; 1 k + 2 k gives 3.3 V)

  HC-SR04 facts: reads 2 cm to 400 cm, beam about 15 degrees, not waterproof (keep it dry and out of
  condensation, e.g. under the tank lid looking down through a hole). Mount it at least 10 cm above the
  highest water level so the water is never inside its 2 cm blind zone.

  Packet sent:  L,<network>,<deviceId>,<motorId>,<type G/O>,<seq>,<level x10>,<distance mm>,<flags>,<battery mV>,<ACK RSSI>
  ACK expected: A,<network>,<deviceId>,<seq>[,<next sample interval s>]
  The motor controller must know this sensor:  SENSOR ADD <deviceId> GROUND   (or OVERHEAD)
*/

#include <SPI.h>
#include <LoRa.h>

// ---------- Your settings ----------
#define FW_VERSION     "1.1.0"
#define DEVICE_ID      "SN-HC0001"     // unique name of this sensor; must start with SN-
#define MOTOR_ID       "MC-E5965C"     // the motor controller this sensor belongs to
#define NETWORK_ID     1009            // must match the controller's network ID (SET NET)
#define TANK_TYPE      'G'             // 'G' ground-level tank, 'O' overhead tank
#define TANK_HEIGHT_CM 150.0f          // inside height: tank bottom to the "full" level
#define OFFSET_CM      10.0f           // sensor face to the "full" level (at least 5, 10 or more is better)
#define SAMPLE_S       30              // measure every 30 s
#define HEARTBEAT_S    300             // send at least every 5 min, even if the level did not change
#define SEND_DELTA_PCT 1.0f            // send when the level changed by this much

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

// ---------- LoRa (must match the motor controller) ----------
#define LORA_FREQ    433E6
#define LORA_SF      9
#define LORA_BW      125E3
#define LORA_CR      5
#define LORA_TX_DBM  10
#define LORA_SYNC    0x12

// ---------- HC-SR04 limits ----------
const float MIN_CM = 2.0f;
const float MAX_CM = 400.0f;

const uint8_t MAX_RETRIES = 2;
const uint32_t ACK_WAIT_MS = 800;

uint16_t seqNo = 0;
float lastSentLevel = -100;
uint32_t lastSentAt = 0;

// What the last measurement and send looked like (shown by JSON / INFO)
float lastDistCm = -1, lastLevelPct = -1;
uint8_t lastFlags = 0, usPings = 0, usNoEcho = 0, usBad = 0;
bool lastAckOk = false;
String rxLine;
String pendingCmd;            // a command that arrived while the radio was busy: run it in the loop

// One ping: distance in cm, or -1 if there was no usable echo
float pingCm() {
  usPings++;
  digitalWrite(US_TRIG, LOW);  delayMicroseconds(4);
  digitalWrite(US_TRIG, HIGH); delayMicroseconds(10);        // HC-SR04 wants a 10 us pulse
  digitalWrite(US_TRIG, LOW);
  unsigned long us = pulseIn(US_ECHO, HIGH, 30000UL);        // gives up after 30 ms (about 5 m)
  if (us == 0) { usNoEcho++; return -1; }
  float cm = us * 0.0343f / 2.0f;                            // speed of sound about 343 m/s
  if (cm < MIN_CM || cm > MAX_CM) { usBad++; return -1; }
  return cm;
}

// Median of 5 pings, so one bad echo doesn't move the level
float medianCm() {
  usPings = usNoEcho = usBad = 0;
  float v[5]; int n = 0;
  for (int i = 0; i < 5; i++) { float d = pingCm(); if (d > 0) v[n++] = d; delay(60); }
  if (n < 3) return -1;
  for (int i = 0; i < n - 1; i++)
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  return v[n / 2];
}

// Level in %, and the flags: bit0 sensor error, bit1 overflow
float levelPercent(float distCm, uint8_t& flags) {
  flags = 0;
  if (distCm < 0) { flags |= 0x01; return -1; }
  float pct = (TANK_HEIGHT_CM - (distCm - OFFSET_CM)) / TANK_HEIGHT_CM * 100.0f;
  if (pct > 102.0f) flags |= 0x02;
  return constrain(pct, 0.0f, 100.0f);
}

// ---------- USB commands (Serial Monitor at 115200 baud with Newline, or the web app) ----------
const char* typeName() { return TANK_TYPE == 'G' ? "GROUND" : "OVERHEAD"; }

void printJson() {     // one line, same keys as sensor_node.ino, so the web app's board check works
  Serial.printf("{\"device\":\"sensor\",\"deviceId\":\"%s\",\"sensorType\":\"%s\",\"userId\":\"\","
                "\"motorCtrlId\":\"%s\",\"tankHeightCm\":%.1f,\"offsetCm\":%.1f,\"networkId\":%u,"
                "\"distanceCm\":%.1f,\"levelPct\":%.1f,\"flags\":%u,\"lastAckRssi\":0,"
                "\"configured\":true,\"fw\":\"%s\",\"us\":{\"pings\":%u,\"noEcho\":%u,\"tooClose\":0,"
                "\"tooFar\":%u,\"closeCm\":-1.0},\"battery\":{\"pin\":0,\"div\":2.00,\"mv\":-1,\"pct\":-1},"
                "\"sleep\":false}\n",
                DEVICE_ID, typeName(), MOTOR_ID, TANK_HEIGHT_CM, OFFSET_CM, (unsigned)NETWORK_ID,
                lastDistCm, lastLevelPct, lastFlags, FW_VERSION, usPings, usNoEcho, usBad);
}

void printInfo() {
  Serial.println("\n============ SENSOR NODE (HC-SR04) ============");
  Serial.printf("Device ID          : %s\n", DEVICE_ID);
  Serial.printf("Sensor type        : %s\n", typeName());
  Serial.printf("Motor control ID   : %s\n", MOTOR_ID);
  Serial.printf("Network ID         : %d\n", NETWORK_ID);
  Serial.printf("Tank height        : %.1f cm   offset %.1f cm\n", TANK_HEIGHT_CM, OFFSET_CM);
  Serial.printf("Firmware           : %s\n", FW_VERSION);
  Serial.printf("Distance / level   : %.1f cm / %.1f %%\n", lastDistCm, lastLevelPct);
  Serial.printf("Last send          : %s\n", seqNo == 0 ? "none yet" : (lastAckOk ? "ACK" : "NO ACK"));
  Serial.println("===============================================");
}

bool waitForAck(uint16_t seq);

bool sendLevel(float levelPct, float distCm, uint8_t flags) {
  seqNo++;
  char pkt[112];
  snprintf(pkt, sizeof(pkt), "L,%u,%s,%s,%c,%u,%d,%d,%u,%d,%d",
           (unsigned)NETWORK_ID, DEVICE_ID, MOTOR_ID, TANK_TYPE, seqNo,
           levelPct < 0 ? -1 : (int)lroundf(levelPct * 10),
           distCm < 0 ? -1 : (int)lroundf(distCm * 10),
           flags, -1 /* battery not measured */, 0 /* ACK RSSI not used here */);
  for (uint8_t attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    LoRa.beginPacket();
    LoRa.print(pkt);
    LoRa.endPacket();
    if (waitForAck(seqNo)) return true;
    delay(random(100, 400));                                 // random back-off before the retry
  }
  return false;
}

// Measure, and send when the level changed, on the heartbeat, or when forced
void cycle(bool force) {
  lastDistCm = medianCm();
  lastLevelPct = levelPercent(lastDistCm, lastFlags);
  Serial.printf("distance %.1f cm   level %.1f %%   flags %u\n", lastDistCm, lastLevelPct, lastFlags);
  bool changed = fabsf(lastLevelPct - lastSentLevel) >= SEND_DELTA_PCT;
  bool heartbeat = millis() - lastSentAt >= HEARTBEAT_S * 1000UL;
  if (force || changed || heartbeat || lastSentLevel < -50) {
    digitalWrite(LED_PIN, HIGH);
    lastAckOk = sendLevel(lastLevelPct, lastDistCm, lastFlags);
    digitalWrite(LED_PIN, LOW);
    Serial.printf("sent #%u: %s\n", seqNo, lastAckOk ? "ACK" : "NO ACK (controller off, out of range, or wrong network ID)");
    lastSentLevel = lastLevelPct;
    lastSentAt = millis();
  }
}

void runCommand(String cmd, bool radioBusy) {
  cmd.trim(); cmd.toUpperCase();
  if (cmd == "JSON") { printJson(); return; }                // always answered at once
  if (cmd == "INFO") { printInfo(); return; }
  if (cmd == "HELP") { Serial.println("Commands: JSON  INFO  READ  SEND  REBOOT  HELP"); return; }
  if (cmd == "READ" || cmd == "SEND" || cmd == "REBOOT") {
    if (radioBusy) { pendingCmd = cmd; return; }             // run it as soon as the radio is free
    if (cmd == "REBOOT") { Serial.println("OK rebooting"); delay(200); ESP.restart(); }
    if (cmd == "READ") {
      lastDistCm = medianCm(); lastLevelPct = levelPercent(lastDistCm, lastFlags);
      Serial.printf("OK dist %.1f cm, level %.1f %%, flags %u, pings %u: %u no echo, %u out of range\n",
                    lastDistCm, lastLevelPct, lastFlags, usPings, usNoEcho, usBad);
    } else cycle(true);
    return;
  }
  if (cmd.length()) Serial.println("ERR unknown command, type HELP");
}

void pollSerial(bool radioBusy) {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') { if (rxLine.length()) { runCommand(rxLine, radioBusy); rxLine = ""; } }
    else if (rxLine.length() < 60) rxLine += c;
  }
}

// Wait for "A,<network>,<deviceId>,<seq>" from the controller (still answering JSON / INFO meanwhile)
bool waitForAck(uint16_t seq) {
  uint32_t t0 = millis();
  while (millis() - t0 < ACK_WAIT_MS) {
    pollSerial(true);
    if (LoRa.parsePacket() > 0) {
      String msg;
      while (LoRa.available()) msg += (char)LoRa.read();
      String want = String("A,") + NETWORK_ID + "," + DEVICE_ID + "," + seq;
      if (msg.startsWith(want)) return true;
    }
    delay(2);
  }
  return false;
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  pinMode(US_TRIG, OUTPUT);
  pinMode(US_ECHO, INPUT);
  digitalWrite(US_TRIG, LOW);

  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_NSS);
  LoRa.setPins(LORA_NSS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ)) {
    Serial.println("LoRa module not found: check the wiring and 3.3 V");
    while (true) { digitalWrite(LED_PIN, !digitalRead(LED_PIN)); pollSerial(true); delay(200); }   // still answers JSON / INFO
  }
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(LORA_CR);
  LoRa.setTxPower(LORA_TX_DBM);
  LoRa.setSyncWord(LORA_SYNC);
  LoRa.enableCrc();
  Serial.printf("HC-SR04 + LoRa sensor %s  v%s  ->  %s, network %d\n", DEVICE_ID, FW_VERSION, MOTOR_ID, NETWORK_ID);
  Serial.printf("ESP32 SDK %s\n", ESP.getSdkVersion());
}

void loop() {
  cycle(false);
  // Wait for the next sample, but keep listening for USB commands
  uint32_t until = millis() + SAMPLE_S * 1000UL;
  while ((int32_t)(until - millis()) > 0) {
    pollSerial(false);
    if (pendingCmd.length()) { String c = pendingCmd; pendingCmd = ""; runCommand(c, false); }
    delay(20);
  }
}
