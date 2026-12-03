# Optional extra sensors on the motor controller (firmware 0.3.14+)

Two add-on parts make a JALOTA site measure what it otherwise estimates. Both are optional: a controller without them
works exactly as before, and both stay **off** until the technician turns them on.

| Part | What it adds | Typical part |
|---|---|---|
| Energy meter | Mains voltage, motor current, power, units used (kWh). Keeps the motor off on low or high voltage, stops it on overload, and spots a dry pump by its current. | PZEM-004T **v3.0**, 100 A version with its split-core current clamp |
| Flow meter | Litres actually pumped, and litres per minute while the motor runs. | Hall-effect pulse sensor on the delivery pipe: YF-S201 (½"), YF-DN25 (1"), YF-DN40 (1½") |

> **Safety.** The energy meter connects to mains (230 V). Its mains side and the current clamp around the motor's
> live wire must be wired by a qualified electrician, with the supply switched off. Never open the controller while
> it is powered.

## Wiring (ESP32 GPIO)

| From | To | Notes |
|---|---|---|
| PZEM-004T **TX** | GPIO **16** | the ESP32 receives on 16 |
| PZEM-004T **RX** | GPIO **25** | the ESP32 sends on 25 |
| PZEM-004T **5V** | **3.3 V** | powering its TTL side from 3.3 V keeps its TX at 3.3 V, safe for the ESP32 (works on v3.0 boards); otherwise use a level shifter |
| PZEM-004T **GND** | GND | |
| PZEM-004T mains L / N | the motor's supply, after its MCB | electrician |
| Current clamp | around the motor's **live** wire only | the arrow on the clamp points towards the motor |
| Flow meter signal (yellow) | GPIO **33** | if the sensor is powered from 5 V, put a 10 kΩ / 20 kΩ divider on the signal (5 V → 3.3 V) |
| Flow meter VCC (red) / GND (black) | 5 V / GND | |

The pins are fixed in the firmware (`METER_RX`, `METER_TX`, `FLOW_PIN`): GPIO 16, 25 and 33 are not used by anything
else on the board.

## Turning them on

Over USB (Serial Monitor, 115200 baud) or from the web app (technician → the site → **Energy and flow meters**):

```
SET METER ON              the energy meter is fitted
SET VMIN 180              keep the motor off below 180 V   (0 = no limit)
SET VMAX 260              ... and above 260 V              (0 = no limit)
SET AMAX 6.5              overload: fault above 6.5 A for 3 s
SET DRYAMPS 2.0           dry run: fault below 2.0 A for 20 s while running
SET FLOW ON               the flow meter is fitted
SET FLOWK 450             its pulses per litre (YF-S201: 450; see the sensor's datasheet)
INFO                      shows the live readings
```

How to choose the current limits: run the motor with water and read its normal current (INFO, or the web app). Set
`AMAX` about 25 % above it and `DRYAMPS` about 30 % below it. A pump without water draws noticeably less current than
one moving water, so `DRYAMPS` catches a dry run faster than the tank-level check (`NORISE`).

Voltage: the motor stays off after the voltage has been outside the range for 5 seconds, and may start again 30 seconds
after it is back inside it (with 5 V to spare). The owner sees "Mains voltage out of range" in the app.

## What the web app does with them

* The owner's motor card shows the voltage, and while the motor runs the current, power and flow.
* The water and electricity card uses the meters' own figures instead of the estimates ("measured by the energy meter").
* A "Mains voltage out of range" alert is raised (and cleared) by itself; overload and dry-run stops appear as motor faults.
* Readings are kept once a minute (table `meter_samples`).
