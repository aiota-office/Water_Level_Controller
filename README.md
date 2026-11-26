# JALOTA: LoRa-Based Wireless Water Level Controller

ESP32 sensor nodes measure the water level in the ground and overhead tanks and send it over LoRa (433 MHz) to a motor controller, which runs the pump by itself. A web app is used for setup, monitoring and firmware.

| Folder | What it is |
|---|---|
| `sensor_node/` | Firmware for the sensor node: ESP32 + SX1278 LoRa + HC-SR04 ultrasonic sensor (the waterproof SR04M-2 and AJ-SR04M also work; the trigger length is tuned automatically) |
| `motor_controller/` | Firmware for the motor controller node: ESP32 + SX1278 LoRa + 2 relays, Wi-Fi link to the web app |
| `webapp/` | Web app: FastAPI backend and React frontend, with four logins (User / Owner, Technician, Supporter, Developer), 3D dashboards, a firmware builder and a firmware library |

Setup and running instructions are in [webapp/README.md](webapp/README.md).

Not in this repository (on purpose): the `.env` files with real settings, the databases, and the firmware build folders. Copy each `.env.example` to `.env` and fill it in.
