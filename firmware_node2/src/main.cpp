/**
 * ============================================================================
 * SMART ROOM CONTROL PANEL (AIoT) — NUT 2 (SENSOR & ACTUATOR NODE)
 * Phan cung: ESP32 DEVKITV1 (ESP32-D0WD-V3, 4MB Flash, CP2102)
 * ============================================================================
 * - Cam bien that: SHT30-IIC (0x44/0x45), PIR HC-SR501 (D27), BH1750 (0x23/0x5C, tuy chon)
 * - Co cau chap hanh: Mach 2 Relay Opto CW-026 (High trigger: IN1=D25, IN2=D26)
 * - Ket noi bao mat: Wi-Fi + NTP UTC + MQTTS 8883 + mTLS (KHONG dung setInsecure())
 * - Topic phan cap Ch2 2.4.3: smartroom/esp32-sensor-01/{telemetry,state,cmd,alert,meta}
 * - Tu dong do lai BH1750 moi 30s neu chua han/chua gan (gui lux: null trung thuc)
 * ============================================================================
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

#include "board_pins.h"
#include "secrets.h"
#include "certs.h"

#define SCHEMA_VERSION  1
#define TOPIC_TELEMETRY "smartroom/" DEVICE_ID "/telemetry"
#define TOPIC_STATE     "smartroom/" DEVICE_ID "/state"
#define TOPIC_CMD       "smartroom/" DEVICE_ID "/cmd"
#define TOPIC_ALERT     "smartroom/" DEVICE_ID "/alert"
#define TOPIC_META      "smartroom/" DEVICE_ID "/meta"

// ============================================================================
// 1. DOI TUONG & TRANG THAI HE THONG
// ============================================================================
WiFiClientSecure wifiClient;
PubSubClient mqttClient(wifiClient);

uint8_t g_sht30Addr = 0;
uint8_t g_bh1750Addr = 0;
bool g_hasSht30 = false;
bool g_hasBh1750 = false;

bool g_lightOn = false;
bool g_fanOn = false;
String g_mode = "AUTO";

float g_tempThreshold = 30.0f;
int g_luxThreshold = 120;
int g_pirTimeoutSec = 15;

float g_lastTemp = NAN;
float g_lastHumid = NAN;
int g_lastLux = -1;
int g_lastMotion = 0;

String g_lastCmdId = "";
bool g_ntpSynced = false;

unsigned long g_lastSensorMs = 0;
unsigned long g_lastBhProbeMs = 0;
unsigned long g_lastMqttRetryMs = 0;
unsigned long g_lastWifiRetryMs = 0;
unsigned long g_lastHeartbeatMs = 0;
unsigned long g_lastAlertMs = 0;
unsigned long g_lastMotionSeenMs = 0;

// ============================================================================
// 2. DRIVER I2C THUAN (SHT30 CRC-8 & BH1750 HOT-PLUG)
// ============================================================================
uint8_t sht30Crc8(const uint8_t* data, size_t len) {
  uint8_t crc = 0xFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (uint8_t b = 0; b < 8; b++) {
      crc = (crc & 0x80) ? (uint8_t)((crc << 1) ^ 0x31) : (uint8_t)(crc << 1);
    }
  }
  return crc;
}

bool probeI2cAddr(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

void detectI2cSensors(bool verbose) {
  if (probeI2cAddr(0x44)) {
    g_sht30Addr = 0x44;
    g_hasSht30 = true;
  } else if (probeI2cAddr(0x45)) {
    g_sht30Addr = 0x45;
    g_hasSht30 = true;
  } else {
    g_sht30Addr = 0;
    g_hasSht30 = false;
  }

  uint8_t nextBh = 0;
  if (probeI2cAddr(0x23)) nextBh = 0x23;
  else if (probeI2cAddr(0x5C)) nextBh = 0x5C;

  if (nextBh != 0) {
    bool wasAbsent = !g_hasBh1750;
    g_bh1750Addr = nextBh;
    g_hasBh1750 = true;
    // Power ON + Continuous High Resolution Mode (1 lx)
    Wire.beginTransmission(g_bh1750Addr);
    Wire.write(0x01);
    Wire.endTransmission();
    Wire.beginTransmission(g_bh1750Addr);
    Wire.write(0x10);
    Wire.endTransmission();
    if (wasAbsent || verbose) {
      Serial.printf("  -> BH1750 detected at 0x%02X\n", g_bh1750Addr);
    }
  } else {
    g_bh1750Addr = 0;
    g_hasBh1750 = false;
    if (verbose) Serial.println("  -> BH1750 chua gan (se gui lux=null va tu do lai moi 30s)");
  }

  if (verbose) {
    if (g_hasSht30) Serial.printf("  -> SHT30 detected at 0x%02X\n", g_sht30Addr);
    else Serial.println("  -> SHT30 KHONG TIM THAY! Kiem tra lai day Nau(3V3), Den(GND), Vang(D21), Xanh(D22).");
  }
}

bool readSht30(float& temp, float& humid) {
  if (!g_hasSht30) return false;
  Wire.beginTransmission(g_sht30Addr);
  Wire.write(0x2C);
  Wire.write(0x06);
  if (Wire.endTransmission() != 0) return false;

  delay(18);
  if (Wire.requestFrom(g_sht30Addr, (uint8_t)6) != 6) return false;

  uint8_t buf[6];
  for (int i = 0; i < 6; i++) buf[i] = Wire.read();

  if (sht30Crc8(buf, 2) != buf[2] || sht30Crc8(buf + 3, 2) != buf[5]) return false;

  uint16_t rawT = ((uint16_t)buf[0] << 8) | buf[1];
  uint16_t rawH = ((uint16_t)buf[3] << 8) | buf[4];
  temp = -45.0f + 175.0f * ((float)rawT / 65535.0f);
  humid = 100.0f * ((float)rawH / 65535.0f);
  if (humid < 0.0f) humid = 0.0f;
  if (humid > 100.0f) humid = 100.0f;
  return true;
}

bool readBh1750(int& lux) {
  if (!g_hasBh1750) return false;
  if (Wire.requestFrom(g_bh1750Addr, (uint8_t)2) != 2) {
    g_hasBh1750 = false;
    return false;
  }
  uint16_t raw = ((uint16_t)Wire.read() << 8) | Wire.read();
  lux = (int)roundf((float)raw / 1.2f);
  return true;
}

// ============================================================================
// 3. DIEU KHIEN RELAY CW-026 (HIGH TRIGGER) & LED TRANG THAI
// ============================================================================
void writeRelayPin(uint8_t pin, bool on) {
#if RELAY_ACTIVE_HIGH
  digitalWrite(pin, on ? HIGH : LOW);
#else
  digitalWrite(pin, on ? LOW : HIGH);
#endif
}

void applyActuators(bool lightOn, bool fanOn) {
  writeRelayPin(PIN_RELAY_LIGHT, lightOn);
  writeRelayPin(PIN_RELAY_FAN, fanOn);
  digitalWrite(PIN_STATUS_LED, (lightOn || fanOn) ? HIGH : LOW);
}

void initActuators() {
  pinMode(PIN_RELAY_LIGHT, OUTPUT);
  pinMode(PIN_RELAY_FAN, OUTPUT);
  pinMode(PIN_STATUS_LED, OUTPUT);
  pinMode(PIN_PIR, INPUT);
  applyActuators(false, false); // An toan: OFF luc khoi dong
}

// ============================================================================
// 4. NTP UTC, WIFI & MQTTS 8883 mTLS
// ============================================================================
unsigned long currentEpochSec() {
  time_t now = time(nullptr);
  if (now > 1700000000) {
    g_ntpSynced = true;
    return (unsigned long)now;
  }
  return millis() / 1000UL;
}

void syncNtpTime() {
  if (WiFi.status() != WL_CONNECTED || g_ntpSynced) return;
  configTime(0, 0, "pool.ntp.org", "time.nist.gov", "time.google.com");
  Serial.print("[NTP] Dong bo gio UTC cho TLS X.509");
  unsigned long start = millis();
  while (time(nullptr) < 1700000000 && millis() - start < 8000UL) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();
  if (time(nullptr) >= 1700000000) {
    g_ntpSynced = true;
    Serial.printf("[NTP] OK (epoch=%lu)\n", (unsigned long)time(nullptr));
  } else {
    Serial.println("[NTP] Chua lay duoc gio UTC, se thu lai sau.");
  }
}

void publishMeta() {
  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["fwVersion"] = FW_VERSION;
  doc["chip"] = ESP.getChipModel();
  doc["mac"] = WiFi.macAddress();
  doc["ip"] = WiFi.localIP().toString();
  doc["tls"] = "mTLS-8883";
  doc["hasSht30"] = g_hasSht30;
  doc["hasBh1750"] = g_hasBh1750;
  doc["hasPir"] = true;
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_META, out.c_str(), true);
}

void publishState(const char* source) {
  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["light"] = g_lightOn;
  doc["fan"] = g_fanOn;
  doc["mode"] = g_mode;
  doc["sensorsConnected"] = g_hasSht30;
  doc["online"] = true;
  doc["source"] = source;
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_STATE, out.c_str());
}

void publishTelemetry() {
  if (!g_hasSht30 || isnan(g_lastTemp) || isnan(g_lastHumid)) {
    Serial.printf("[SENSOR] SHT30 chua san sang | PIR=%d | Light=%s | Fan=%s | Mode=%s\n",
                  g_lastMotion, g_lightOn ? "ON" : "OFF", g_fanOn ? "ON" : "OFF", g_mode.c_str());
    return;
  }

  Serial.printf("[SENSOR] T=%.1f C | H=%.1f %% | Lux=%s | PIR=%d | Light=%s | Fan=%s | Mode=%s\n",
                g_lastTemp, g_lastHumid,
                g_hasBh1750 ? String(g_lastLux).c_str() : "null",
                g_lastMotion,
                g_lightOn ? "ON" : "OFF", g_fanOn ? "ON" : "OFF", g_mode.c_str());

  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["temp"] = roundf(g_lastTemp * 10.0f) / 10.0f;
  doc["humid"] = roundf(g_lastHumid * 10.0f) / 10.0f;
  if (g_hasBh1750 && g_lastLux >= 0) {
    doc["lux"] = g_lastLux;
  } else {
    doc["lux"] = nullptr; // Trung thuc khi chua han/chua gan BH1750
  }
  doc["motion"] = g_lastMotion;
  doc["light"] = g_lightOn;
  doc["fan"] = g_fanOn;
  doc["mode"] = g_mode;
  doc["mock"] = false;
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_TELEMETRY, out.c_str());
}

void publishAlertIfNeeded() {
  if (!g_hasSht30 || isnan(g_lastTemp) || g_lastTemp < g_tempThreshold) return;
  if (millis() - g_lastAlertMs < 20000UL) return;
  g_lastAlertMs = millis();

  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["type"] = "OVER_TEMP";
  doc["severity"] = "warning";
  doc["value"] = roundf(g_lastTemp * 10.0f) / 10.0f;
  doc["message"] = "Nhiet do vuot nguong " + String(g_tempThreshold, 1) + " C";
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_ALERT, out.c_str());
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String msg;
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];

  Serial.printf("[MQTTS SUB] %s -> %s\n", topic, msg.c_str());
  JsonDocument doc;
  if (deserializeJson(doc, msg) != DeserializationError::Ok) return;

  // Khu trung lap lenh QoS 1 bang cmdId (Ch2 tr. 58)
  if (doc["cmdId"].is<const char*>()) {
    String cmdId = doc["cmdId"].as<const char*>();
    if (cmdId.length() > 0 && cmdId == g_lastCmdId) {
      Serial.printf("[MQTTS] Bo qua cmdId trung lap: %s\n", cmdId.c_str());
      return;
    }
    g_lastCmdId = cmdId;
  }

  if (doc["tempThreshold"].is<float>() || doc["tempThreshold"].is<int>()) {
    g_tempThreshold = doc["tempThreshold"].as<float>();
  }
  if (doc["luxThreshold"].is<int>()) {
    g_luxThreshold = doc["luxThreshold"].as<int>();
  }
  if (doc["pirTimeoutSec"].is<int>()) {
    g_pirTimeoutSec = doc["pirTimeoutSec"].as<int>();
  }
  if (doc["mode"].is<const char*>()) {
    String m = doc["mode"].as<const char*>();
    if (m == "AUTO" || m == "MANUAL") g_mode = m;
  }
  if (doc["light"].is<bool>()) g_lightOn = doc["light"].as<bool>();
  if (doc["fan"].is<bool>()) g_fanOn = doc["fan"].as<bool>();

  applyActuators(g_lightOn, g_fanOn);
  publishState(doc["source"] | "web");
}

void fetchInitialConfig() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  String url = String(API_BASE_URL) + "/api/config";
  http.setTimeout(3000);
  if (http.begin(url)) {
    if (http.GET() == 200) {
      JsonDocument doc;
      if (deserializeJson(doc, http.getString()) == DeserializationError::Ok) {
        if (doc["tempThreshold"].is<float>() || doc["tempThreshold"].is<int>()) {
          g_tempThreshold = doc["tempThreshold"].as<float>();
        }
        if (doc["luxThreshold"].is<int>()) g_luxThreshold = doc["luxThreshold"].as<int>();
        if (doc["pirTimeoutSec"].is<int>()) g_pirTimeoutSec = doc["pirTimeoutSec"].as<int>();
        if (doc["mode"].is<const char*>()) g_mode = doc["mode"].as<const char*>();
        Serial.printf("[REST] Config: T>=%.1fC, Lux<%d, PIR=%ds, Mode=%s\n",
                      g_tempThreshold, g_luxThreshold, g_pirTimeoutSec, g_mode.c_str());
      }
    }
    http.end();
  }
}

void setupNetwork() {
  if (strlen(WIFI_SSID) == 0) {
    Serial.println("[WiFi] WIFI_SSID dang trong -> Chi doc Serial cuc bo.");
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 10000UL) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WiFi] Connected, IP: %s\n", WiFi.localIP().toString().c_str());
    syncNtpTime();
    fetchInitialConfig();
  } else {
    Serial.println("[WiFi] Chua ket noi duoc, se thu lai trong nen.");
  }

  // Bat buoc xac thuc X.509 & mTLS (TUYET DOI KHONG dung setInsecure() — Ch4 tr. 53)
  wifiClient.setCACert(MQTT_CA_CERT);
  wifiClient.setCertificate(MQTT_CLIENT_CERT);
  wifiClient.setPrivateKey(MQTT_CLIENT_KEY);

  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
  mqttClient.setBufferSize(1024);
}

void maintainMqtt() {
  if (strlen(WIFI_SSID) == 0) return;

  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - g_lastWifiRetryMs >= 10000UL) {
      g_lastWifiRetryMs = millis();
      Serial.println("[WiFi] Reconnecting...");
      WiFi.reconnect();
    }
    return;
  }

  if (!g_ntpSynced) syncNtpTime();

  if (!mqttClient.connected()) {
    if (millis() - g_lastMqttRetryMs >= 4000UL) {
      g_lastMqttRetryMs = millis();
      String cid = String("sensor01_") + String((uint32_t)esp_random(), HEX);
      const char* lwtPayload =
          "{\"schemaVersion\":1,\"deviceId\":\"" DEVICE_ID "\",\"online\":false,\"source\":\"lwt\"}";
      if (mqttClient.connect(cid.c_str(), nullptr, nullptr, TOPIC_STATE, 1, false, lwtPayload)) {
        Serial.println("[MQTTS] Connected securely to Broker (mTLS 8883)!");
        mqttClient.subscribe(TOPIC_CMD, 1);
        publishMeta();
        publishState("boot");
        g_lastHeartbeatMs = millis();
      } else {
        Serial.printf("[MQTTS] Connect failed, rc=%d\n", mqttClient.state());
      }
    }
  } else {
    mqttClient.loop();
  }
}

// ============================================================================
// 5. TU DONG HOA CAN BIEN (AUTO MODE — Ch3 3.4.1)
// ============================================================================
void updateAutoLogic() {
  if (g_mode != "AUTO") return;

  if (g_lastMotion == 1) {
    g_lastMotionSeenMs = millis();
  }
  bool presenceActive =
      (g_lastMotion == 1) ||
      (g_lastMotionSeenMs > 0 && (millis() - g_lastMotionSeenMs < (unsigned long)g_pirTimeoutSec * 1000UL));

  bool nextFan = g_hasSht30 && !isnan(g_lastTemp) ? (g_lastTemp >= g_tempThreshold) : g_fanOn;
  // Neu da gan BH1750: bat den khi co nguoi VA thieu sang. Neu chua han BH1750: bat den khi co nguoi.
  bool nextLight = g_hasBh1750 && g_lastLux >= 0
                       ? (presenceActive && g_lastLux < g_luxThreshold)
                       : presenceActive;

  if (nextFan != g_fanOn || nextLight != g_lightOn) {
    g_fanOn = nextFan;
    g_lightOn = nextLight;
    applyActuators(g_lightOn, g_fanOn);
    publishState("auto");
  }
}

// ============================================================================
// 6. SETUP & LOOP
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(800);

  Serial.println("\n====================================================");
  Serial.println("  SMART ROOM AIoT — NODE 2 (ESP32-SENSOR-01)");
  Serial.println("====================================================");
  Serial.printf("Chip Model : %s (Rev %d)\n", ESP.getChipModel(), ESP.getChipRevision());
  Serial.printf("Flash Size : %.2f MB\n", ESP.getFlashChipSize() / (1024.0 * 1024.0));
  Serial.printf("MAC Addr   : %s\n", WiFi.macAddress().c_str());

  initActuators();

  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Serial.printf("Scanning I2C on SDA=D%d, SCL=D%d...\n", PIN_I2C_SDA, PIN_I2C_SCL);
  detectI2cSensors(true);

  setupNetwork();
  g_lastMotionSeenMs = 0;
  g_lastBhProbeMs = millis();
}

void loop() {
  maintainMqtt();

  // Tu quet lai SHT30/BH1750 moi 30s neu chua thay (huu ich khi thu 7 han cam BH1750)
  if ((!g_hasSht30 || !g_hasBh1750) && (millis() - g_lastBhProbeMs >= 30000UL)) {
    g_lastBhProbeMs = millis();
    bool prevBh = g_hasBh1750;
    bool prevSht = g_hasSht30;
    detectI2cSensors(false);
    if (prevBh != g_hasBh1750 || prevSht != g_hasSht30) {
      publishMeta();
    }
  }

  // Heartbeat 5s neu SHT30 chua duoc doc de bao online cho Server
  if (mqttClient.connected() && !g_hasSht30 && (millis() - g_lastHeartbeatMs >= 5000UL)) {
    g_lastHeartbeatMs = millis();
    publishState("heartbeat");
  }

  if (g_lastSensorMs == 0 || (millis() - g_lastSensorMs >= 3000UL)) {
    g_lastSensorMs = millis();
    g_lastMotion = digitalRead(PIN_PIR) == HIGH ? 1 : 0;

    float t = NAN, h = NAN;
    if (readSht30(t, h)) {
      g_lastTemp = t;
      g_lastHumid = h;
    }

    int lux = -1;
    if (readBh1750(lux)) {
      g_lastLux = lux;
    } else if (!g_hasBh1750) {
      g_lastLux = -1;
    }

    updateAutoLogic();
    publishTelemetry();
    publishAlertIfNeeded();
  }

  delay(20);
}
