# PCB design prompt: wireless motor controller

Copy everything inside the box below into the AI tool. The pin map in it matches `motor_controller/motor_controller.ino`
(firmware 0.3.12). If any pin changes on the board, the firmware's `#define` lines must change too.

```text
You are an experienced PCB design engineer. Design a production-ready 2-layer PCB for a wireless water-pump motor
controller. Give me: (1) a block diagram, (2) the full schematic for every block with part values, (3) a BOM with
manufacturer part numbers (and LCSC numbers where you can), (4) placement and routing rules, (5) a design-check list
(creepage, current, thermal, EMC), and (6) step-by-step instructions to draw it in KiCad 8. Ask me before you change
anything marked FIXED. Explain every protection part you add.

=== WHAT THE BOARD DOES ===
An ESP32 receives water levels from sensor nodes over LoRa 433 MHz and switches a pump motor through a relay
(directly for a small motor up to about 1 HP, or through a contactor / starter for bigger motors). It also connects to
Wi-Fi. It is installed in a hot, humid pump room and runs from 230 V AC mains, 24 hours a day.

=== MAIN PARTS (FIXED) ===
- ESP32-WROOM-32E module (4 MB flash)
- Ai-Thinker Ra-02 LoRa module (SX1278, 433 MHz, SMD 16-pad, 2.0 mm pitch), IPEX antenna connector
- 2 x Songle SRD-05VDC-SL-C relays (5 V coil, about 70 ohm / 72 mA; contacts 10 A 250 VAC)
- The relay inputs are ACTIVE-LOW: GPIO LOW = relay ON, GPIO HIGH or floating = relay OFF

=== PIN MAP (FIXED - hard-coded in the firmware) ===
| Function                    | ESP32 GPIO | Notes                                                   |
|-----------------------------|------------|---------------------------------------------------------|
| LoRa SCK                    | GPIO18     | VSPI                                                    |
| LoRa MISO                   | GPIO19     |                                                         |
| LoRa MOSI                   | GPIO23     |                                                         |
| LoRa NSS (chip select)      | GPIO5      | strapping pin: 10k pull-up to 3V3                       |
| LoRa RST                    | GPIO27     |                                                         |
| LoRa DIO0 (interrupt)       | GPIO26     |                                                         |
| Relay 1 (motor ON / START)  | GPIO4      | active-LOW                                              |
| Relay 2 (STOP / spare)      | GPIO17     | active-LOW                                              |
| Status LED                  | GPIO2      | strapping pin: LED + 1k to GND only                     |
| Programming UART            | GPIO1 TX0, GPIO3 RX0                                     |
| Boot / reset                | GPIO0 (BOOT button), EN (RESET button)                   |
Do NOT use GPIO6-11 (internal flash) or GPIO12 (flash-voltage strapping pin: leave it unconnected).

=== EXTERNAL I/O FOR FUTURE SENSORS (please add all of these) ===
Every external pin gets a series resistor (100-330 ohm), an ESD/TVS diode to GND (e.g. PESD5V0 / SMAJ5.0A class),
and is on a labelled, keyed connector (JST-XH 2.54 mm or pluggable terminal). Each header also brings out its supply.
- J_US   "Ultrasonic / 5 V digital": 5V, GND, GPIO33 (output), GPIO32 (input through a 1k/2k divider for 5 V echo
         signals, with a solder jumper to bypass the divider for 3.3 V sensors)
- J_AN   "Analog in (0-3.3 V)": 3V3, GND, GPIO34, GPIO35 (input-only ADC1), each with an RC filter (1k + 100 nF) and an
         empty footprint for a divider so 0-5 V / 0-10 V sensors can be used later (also suitable for a current
         transformer such as SCT-013 for pump-current sensing)
- J_I2C  "I2C": 3V3, GND, GPIO21 SDA, GPIO22 SCL with 4.7k pull-ups (display, temperature, pressure sensors)
- J_GPIO "General I/O": 3V3, GND, GPIO13, GPIO14, GPIO16, GPIO25
- J_ISO  "Isolated inputs" (2 channels, PC817 opto-couplers): for 12-24 V DC dry contacts such as a contactor auxiliary
         contact (motor-running feedback) or a float switch. Outputs to GPIO36 and GPIO39 (input-only, no internal
         pull-ups, so add 10k pull-ups to 3V3). Input side: series resistor sized for 12-24 V, reverse-polarity diode.
- J_PROG "Programming": 3V3, GND, TX0, RX0, EN, IO0 (6-pin 2.54 mm)

=== POWER SUPPLY ===
- Mains input terminal: L, N, PE (5.08 mm, 300 V / 15 A rated)
- Input protection: slow fuse T500mA (5x20 mm holder) in L, MOV 275 VAC (e.g. 10D471K) across L-N after the fuse,
  optional NTC inrush limiter
- AC-DC module: Hi-Link HLK-5M05 (5 V, 1 A / 5 W). Do not use the 3 W HLK-PM01: Wi-Fi + LoRa + 2 relay coils need about
  700-900 mA peak. Add 470 uF / 16 V low-ESR + 100 nF on the 5 V output.
- Optional second input: 5-12 V DC barrel jack with reverse-polarity protection (P-MOSFET or Schottky) and a 1 A
  polyfuse, OR-ed with the HLK output
- 3.3 V rail: at least 1 A. Prefer a synchronous buck (e.g. AP63203 or TPS62133); if you use an LDO (AMS1117-3.3 /
  LDL1117), give it at least 2 cm2 of copper and check its temperature at 800 mA.
- Decoupling: 100 uF + 10 uF + 100 nF at the ESP32 3V3 pin; 100 uF + 10 uF + 100 nF right at the Ra-02 VCC pad.
  This is important: a supply dip during a LoRa or Wi-Fi transmit burst has reset the radio in testing.
- Power LED, test points for 5V, 3V3, GND

=== RELAY DRIVER (x2, identical; ACTIVE-LOW) ===
- ESP32 GPIO -> PC817 opto LED cathode; LED anode -> 330 ohm -> 3V3 (feed the opto LED from 3V3, NOT 5 V, so the GPIO
  never sees more than 3.3 V). GPIO LOW = LED on = relay ON.
- 10k pull-up from the GPIO to 3V3, so the relay stays OFF during power-up, reset, flashing and while the firmware
  holds the pin as input (the firmware releases the pin to switch OFF).
- Opto output drives a logic-level N-MOSFET (AO3400A) or NPN (SS8050 with 1k base resistor), with a 10k pull-down at the
  gate/base, low-side switching the relay coil from 5 V.
- Flyback diode across every coil (1N4148W or 1N4007/SS14), plus a red "relay ON" LED with resistor across the coil.
- Optional jumper so the relay coils can run from a separate 5 V supply (JD-VCC style) for full isolation.

=== RELAY CONTACT SIDE (MAINS) - CIRCUIT PROTECTION ===
- Each relay: 3-pin screw terminal COM / NO / NC (5.08 mm, 300 V / 15 A)
- Fuse on each relay COM line: 10 A slow-blow in a 5x20 mm holder (or a clear note to use an external MCB)
- RC snubber across each relay contact (100 ohm 1/2 W + 100 nF X2 275 VAC) for the inductive motor / contactor coil
- MOV 275 VAC (e.g. S14K275) across each load output
- Traces carrying 10 A: at least 4 mm wide on 2 oz copper (or 6 mm on 1 oz), solder-mask opening so they can be tinned
- Creepage / clearance: at least 6.4 mm (8 mm preferred) between any mains copper and low-voltage copper, 3 mm between
  L and N. Milled slots (1 mm wide) under each relay between the coil pins and the contact pins, and around the
  AC-DC module.
- No ground pour or low-voltage traces on the mains side. Silkscreen high-voltage warning symbols and terminal labels.
- Add a silkscreen note: motors above 1 HP or three-phase must use a contactor or starter; the relay then switches
  only the contactor coil (keep the overload relay in the coil line). In STARTER mode Relay 1 NO goes across the START
  button and Relay 2 NC in series with the STOP button.

=== USB PROGRAMMING (onboard) ===
USB-C connector + CH340C (or CP2102N) USB-UART, with the standard 2-transistor auto-reset / auto-boot circuit on EN and
GPIO0, ESD protection on D+/D-, 5.1k CC pull-downs. Also BOOT and RESET push buttons, EN RC network (10k + 1 uF).

=== LAYOUT RULES ===
- Board about 100 x 80 mm, 2 layers, FR-4 1.6 mm, 2 oz copper, lead-free HASL, 4 x M3 mounting holes; it must fit an
  IP65 box (about 150 x 110 x 70 mm). Recommend conformal coating (humid pump room).
- Three clear zones: mains (relays, fuses, MOVs, AC-DC module, terminals) on one edge; low-voltage logic in the middle;
  radios on the opposite edge.
- ESP32 module antenna over the board edge or with a 15 mm copper keep-out on both layers. Ra-02 at the other edge,
  with the IPEX-to-SMA pigtail going to a bulkhead SMA on the box. Keep the two antennas at least 5 cm apart and both
  away from the relays.
- Solid ground plane under the logic and radio zones; short, direct SPI traces between ESP32 and Ra-02.
- Test points: 5V, 3V3, GND, GPIO4, GPIO17, EN, IO0, LoRa NSS, LoRa DIO0.
- Label every connector and pin on the silkscreen, plus board name, version and "Relay: active-LOW".

=== FIRMWARE NOTE (please keep this in the design notes) ===
The firmware has  #define RELAY_ACTIVE_HIGH  . For this board it must be 0 (active-LOW). In that mode the firmware
drives the pin LOW for ON and releases it (input) for OFF, so the 10k pull-up to 3V3 is what keeps the relay OFF.
```
