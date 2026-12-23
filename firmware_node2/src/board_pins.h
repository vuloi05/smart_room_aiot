#pragma once

// ============================================================================
// Dinh danh Nut 2 — Node cam bien & chap hanh (ESP32 DEVKITV1 30 chan)
// ============================================================================
#define DEVICE_ID  "esp32-sensor-01"
#define FW_VERSION "1.0.0-mtls"

// --- Bus I2C chung cho SHT30 (0x44/0x45) & BH1750 (0x23/0x5C) ---
// SHT30 thuc te (theo tem day): Nau=VCC(3V3), Den=GND, Vang=DATA(D21), Xanh duong=CLK(D22)
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22

// --- Cam bien chuyen dong PIR HC-SR501 (jumper vang o vi tri H) ---
// Mat sau PIR: chan sat diode cam = VCC(5V/VIN), giua = OUT(D27), con lai = GND
#define PIN_PIR 27

// --- Mach 2 Relay Opto CW-026 (5VDC) ---
// Jumper S1/S2 tren mach thuc te dang cam o muc High (Com - High) => HIGH = dong Relay
#define RELAY_ACTIVE_HIGH 1
#define PIN_RELAY_LIGHT   25 // IN1 (Den phong / LED MKE-M01 qua COM1-NO1)
#define PIN_RELAY_FAN     26 // IN2 (Quat lam mat)

// --- LED xanh tich hop tren bo ESP32 DevKitV1 ---
#define PIN_STATUS_LED 2
