#pragma once

#include <Arduino.h>
#include <math.h>
#include "board_pins.h"

struct RoomReading {
  float temp;
  float humid;
  int lux;
  int motion;
  bool hasTempHumid;
  bool hasLux;
  bool hasPir;
  bool valid;
};

static unsigned long g_overTempEndMs = 0;
static int g_mockMotion = 1;
static uint32_t g_mockStep = 0;

inline void halInitActuators() {
  pinMode(PIN_RELAY_LIGHT, OUTPUT);
  pinMode(PIN_RELAY_FAN, OUTPUT);
  digitalWrite(PIN_RELAY_LIGHT, LOW);
  digitalWrite(PIN_RELAY_FAN, LOW);

#if !USE_MOCK_SENSORS && HAS_PIR_SENSOR
  pinMode(PIN_PIR, INPUT);
#endif
}

inline void halApplyActuators(bool light, bool fan) {
  digitalWrite(PIN_RELAY_LIGHT, light ? HIGH : LOW);
  digitalWrite(PIN_RELAY_FAN, fan ? HIGH : LOW);
}

inline void halTriggerOverTempTest() {
  g_overTempEndMs = millis() + 12000UL;
}

inline void halToggleMockMotion() {
  g_mockMotion = (g_mockMotion == 1) ? 0 : 1;
}

inline RoomReading halReadSensors() {
  RoomReading r{NAN, NAN, -1, -1, false, false, false, false};

#if USE_MOCK_SENSORS
  g_mockStep++;
  float wave = sinf(g_mockStep * 0.25f);
  r.temp = 28.2f + 1.4f * wave;
  if (millis() < g_overTempEndMs) {
    r.temp += 5.5f; // Day nhiet do gia lap > 30C de test canh bao va tu dong bat quat
  }
  r.humid = 61.5f + 4.0f * cosf(g_mockStep * 0.18f);
  r.lux = 135 + (int)(55.0f * sinf(g_mockStep * 0.15f));
  r.motion = g_mockMotion;
  r.hasTempHumid = true;
  r.hasLux = true;
  r.hasPir = true;
  r.valid = true;
#else
  // Chua gan cam bien I2C roi (SHT30/BME280, BH1750) -> giu false de bao "Chua co du lieu"
#if HAS_PIR_SENSOR
  r.motion = (digitalRead(PIN_PIR) == HIGH) ? 1 : 0;
  r.hasPir = true;
#endif
  r.valid = (r.hasTempHumid || r.hasLux || r.hasPir);
#endif

  return r;
}
