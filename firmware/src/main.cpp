/**
 * ============================================================================
 * SMART ROOM CONTROL PANEL (AIoT) — IT4735 HUST
 * Phan cung: ESP32-S3 ES3C28P (2.8" ILI9341V + Touch FT6336G + 8MB OPI PSRAM)
 * ============================================================================
 * Giai doan 1 (Hardware Bring-up + Mock Sensors + MQTT/REST Sync):
 * - Self-test PSRAM, Flash, quet I2C (0x18 ES8311, 0x38 FT6336G), RGB LED (IO42).
 * - Giao dien cam ung 240x320 voi cac nut bam DEN, QUAT, MODE, TEST +5C.
 * - Dong bo 2 chieu voi Mosquitto MQTT Broker & Backend Node.js khi co Wi-Fi.
 * ============================================================================
 */

#include <Arduino.h>
#include <esp_system.h>
#include <Wire.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <ESPmDNS.h>
#include <time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_NeoPixel.h>

#include "board_pins.h"
#include "secrets.h"
#include "certs.h"
#include "display_driver.h"
#include "hal_sensors.h"
#include "audio_es8311.h"
#include "wake_word_sr.h"

#define FW_VERSION      "2.0.0-mtls"
#define SCHEMA_VERSION  1

#define TOPIC_TELEMETRY "smartroom/" DEVICE_ID "/telemetry"
#define TOPIC_STATE     "smartroom/" DEVICE_ID "/state"
#define TOPIC_CMD       "smartroom/" DEVICE_ID "/cmd"
#define TOPIC_ALERT           "smartroom/" DEVICE_ID "/alert"
#define TOPIC_META            "smartroom/" DEVICE_ID "/meta"
#define TOPIC_CONFIG          "smartroom/config"
#define TOPIC_VOICE_START     "smartroom/" DEVICE_ID "/voice/start"
#define TOPIC_VOICE_CHUNK     "smartroom/" DEVICE_ID "/voice/chunk"
#define TOPIC_VOICE_END       "smartroom/" DEVICE_ID "/voice/end"
#define TOPIC_VOICE_REPLY     "smartroom/" DEVICE_ID "/voice/reply"
#define SENSOR_NODE_TELEMETRY "smartroom/esp32-sensor-01/telemetry"
#define SENSOR_NODE_STATE     "smartroom/esp32-sensor-01/state"

class MdnsTlsClient : public WiFiClientSecure {
 public:
  using WiFiClientSecure::connect;
  const char* tlsHostname = MQTT_TLS_HOSTNAME;
  const char* caCertPtr = nullptr;
  const char* clientCertPtr = nullptr;
  const char* clientKeyPtr = nullptr;

  void configureMtls(const char* sniHost, const char* ca, const char* cert, const char* key) {
    tlsHostname = sniHost;
    caCertPtr = ca;
    clientCertPtr = cert;
    clientKeyPtr = key;
    setCACert(ca);
    setCertificate(cert);
    setPrivateKey(key);
  }

  int connect(IPAddress ip, uint16_t port) override {
    return WiFiClientSecure::connect(ip, port, tlsHostname, caCertPtr, clientCertPtr, clientKeyPtr);
  }

  int connect(const char* host, uint16_t port) override {
    IPAddress ip;
    if (ip.fromString(host)) {
      return WiFiClientSecure::connect(ip, port, tlsHostname, caCertPtr, clientCertPtr, clientKeyPtr);
    }
    return WiFiClientSecure::connect(host, port, caCertPtr, clientCertPtr, clientKeyPtr);
  }
};

// ============================================================================
// 1. DOI TUONG PHAN CUNG & TRANG THAI HE THONG
// ============================================================================
LGFX lcd;
Adafruit_NeoPixel rgbLed(1, PIN_BOARD_RGB_LED, NEO_GRB + NEO_KHZ800);
MdnsTlsClient wifiClient;
PubSubClient mqttClient(wifiClient);
String g_lastCmdId = "";
bool g_ntpSynced = false;
unsigned long g_lastRemoteSensorMs = 0;
int g_activeProfileIdx = -1;
IPAddress g_brokerIp(0, 0, 0, 0);
bool g_mdnsStarted = false;
int g_mqttFailCount = 0;

struct TouchRect {
  int16_t x, y, w, h;
  bool contains(int16_t px, int16_t py) const {
    return px >= x && px <= (x + w) && py >= y && py <= (y + h);
  }
};

// Vung toa do 4 nut bam tren man hinh doc 240x320
const TouchRect BTN_LIGHT = {10, 174, 106, 56};
const TouchRect BTN_FAN   = {124, 174, 106, 56};
const TouchRect BTN_MODE  = {10, 240, 220, 46};
const TouchRect BTN_WAKE  = {10, 5, 86, 28};

bool g_lightOn = false;
bool g_fanOn = false;
String g_mode = "AUTO";

float g_tempThreshold = 30.0f;
int g_luxThreshold = 120;
int g_pirTimeoutSec = 15;

RoomReading g_lastReading{NAN, NAN, -1, -1, false, false, false, false};

unsigned long g_lastSensorMs = 0;
unsigned long g_lastMqttRetryMs = 0;
unsigned long g_lastWifiRetryMs = 0;
unsigned long g_lastHeartbeatMs = 0;
unsigned long g_lastTouchMs = 0;
unsigned long g_lastAlertMs = 0;
unsigned long g_lastMotionSeenMs = 0;

bool g_wifiConfigured = false;
bool g_needsRedraw = true;

enum VoiceUiState { VOICE_IDLE = 0, VOICE_RECORDING = 1, VOICE_PROCESSING = 2 };
VoiceUiState g_voiceState = VOICE_IDLE;
unsigned long g_voiceProcessingStartMs = 0;
String g_voiceBannerText = "";
unsigned long g_voiceBannerUntilMs = 0;
String g_lastSpokenText = "";
int g_pendingVoiceChime = 0; // 0 = none, 1 = ok, 2 = error

// Chuyen tieng Viet UTF-8 sang ASCII khong dau de hien dep tren font LCD mac dinh
String toLcdAscii(const String& src) {
  static const char* MAP[][2] = {
    {"á","a"},{"à","a"},{"ả","a"},{"ã","a"},{"ạ","a"},{"ă","a"},{"ắ","a"},{"ằ","a"},{"ẳ","a"},{"ẵ","a"},{"ặ","a"},
    {"â","a"},{"ấ","a"},{"ầ","a"},{"ẩ","a"},{"ẫ","a"},{"ậ","a"},{"đ","d"},
    {"é","e"},{"è","e"},{"ẻ","e"},{"ẽ","e"},{"ẹ","e"},{"ê","e"},{"ế","e"},{"ề","e"},{"ể","e"},{"ễ","e"},{"ệ","e"},
    {"í","i"},{"ì","i"},{"ỉ","i"},{"ĩ","i"},{"ị","i"},
    {"ó","o"},{"ò","o"},{"ỏ","o"},{"õ","o"},{"ọ","o"},{"ô","o"},{"ố","o"},{"ồ","o"},{"ổ","o"},{"ỗ","o"},{"ộ","o"},
    {"ơ","o"},{"ớ","o"},{"ờ","o"},{"ở","o"},{"ỡ","o"},{"ợ","o"},
    {"ú","u"},{"ù","u"},{"ủ","u"},{"ũ","u"},{"ụ","u"},{"ư","u"},{"ứ","u"},{"ừ","u"},{"ử","u"},{"ữ","u"},{"ự","u"},
    {"ý","y"},{"ỳ","y"},{"ỷ","y"},{"ỹ","y"},{"ỵ","y"},
    {"Á","A"},{"À","A"},{"Ả","A"},{"Ã","A"},{"Ạ","A"},{"Ă","A"},{"Ắ","A"},{"Ằ","A"},{"Ẳ","A"},{"Ẵ","A"},{"Ặ","A"},
    {"Â","A"},{"Ấ","A"},{"Ầ","A"},{"Ẩ","A"},{"Ẫ","A"},{"Ậ","A"},{"Đ","D"},
    {"É","E"},{"È","E"},{"Ẻ","E"},{"Ẽ","E"},{"Ẹ","E"},{"Ê","E"},{"Ế","E"},{"Ề","E"},{"Ể","E"},{"Ễ","E"},{"Ệ","E"},
    {"Í","I"},{"Ì","I"},{"Ỉ","I"},{"Ĩ","I"},{"Ị","I"},
    {"Ó","O"},{"Ò","O"},{"Ỏ","O"},{"Õ","O"},{"Ọ","O"},{"Ô","O"},{"Ố","O"},{"Ồ","O"},{"Ổ","O"},{"Ỗ","O"},{"Ộ","O"},
    {"Ơ","O"},{"Ớ","O"},{"Ờ","O"},{"Ở","O"},{"Ỡ","O"},{"Ợ","O"},
    {"Ú","U"},{"Ù","U"},{"Ủ","U"},{"Ũ","U"},{"Ụ","U"},{"Ư","U"},{"Ứ","U"},{"Ừ","U"},{"Ử","U"},{"Ữ","U"},{"Ự","U"},
    {"Ý","Y"},{"Ỳ","Y"},{"Ỷ","Y"},{"Ỹ","Y"},{"Ỵ","Y"}
  };
  String out = src;
  for (size_t i = 0; i < sizeof(MAP) / sizeof(MAP[0]); i++) {
    out.replace(MAP[i][0], MAP[i][1]);
  }
  String clean;
  clean.reserve(out.length());
  for (size_t i = 0; i < out.length(); i++) {
    unsigned char ch = (unsigned char)out[i];
    if (ch >= 32 && ch <= 126) clean += (char)ch;
  }
  if (clean.length() > 34) clean = clean.substring(0, 31) + "...";
  return clean;
}

// ============================================================================
// 2. BANG MAU KIEN TRUC (KHOP VOI WEB DASHBOARD)
// ============================================================================
uint16_t cBg()      { return lcd.color565(23, 33, 43); }    // #17212B
uint16_t cCard()    { return lcd.color565(31, 45, 59); }    // #1F2D3B
uint16_t cBorder()  { return lcd.color565(47, 65, 84); }    // #2F4154
uint16_t cTeal()    { return lcd.color565(15, 118, 110); }  // #0F766E
uint16_t cTealHi()  { return lcd.color565(20, 184, 166); }  // #14B8A6
uint16_t cWarn()    { return lcd.color565(194, 65, 12); }   // #C2410C
uint16_t cText()    { return lcd.color565(241, 245, 249); } // #F1F5F9
uint16_t cMuted()   { return lcd.color565(148, 163, 184); } // #94A3B8

// ============================================================================
// 3. HAM HO TRO RGB, I2C SCAN, WIFI & MQTT
// ============================================================================
void setRgbColor(uint8_t r, uint8_t g, uint8_t b) {
  rgbLed.setPixelColor(0, rgbLed.Color(r, g, b));
  rgbLed.show();
}

void updateStatusRgb() {
  if (g_lastReading.hasTempHumid && g_lastReading.temp >= g_tempThreshold) {
    setRgbColor(220, 60, 0); // Canh bao qua nhiet: Cam/Do
  } else if (g_lightOn || g_fanOn) {
    setRgbColor(0, 120, 110); // Dang bat thiet bi: Xanh ngoc
  } else {
    setRgbColor(0, 80, 30); // Binh thuong: Xanh la diu
  }
}

void runHardwareSelfTest() {
  Serial.println("\n====================================================");
  Serial.println("  SMART ROOM AIoT — ES3C28P HARDWARE SELF-TEST");
  Serial.println("====================================================");
  Serial.printf("Chip Model : %s (Rev %d)\n", ESP.getChipModel(), ESP.getChipRevision());
  Serial.printf("Flash Size : %.2f MB\n", ESP.getFlashChipSize() / (1024.0 * 1024.0));
  Serial.printf("PSRAM Found: %s (%.2f MB)\n",
                psramFound() ? "YES" : "NO",
                ESP.getPsramSize() / (1024.0 * 1024.0));

  // Kiem tra RGB LED IO42
  rgbLed.begin();
  rgbLed.setBrightness(40);
  setRgbColor(180, 0, 0); delay(150);
  setRgbColor(0, 180, 0); delay(150);
  setRgbColor(0, 0, 180); delay(150);
  setRgbColor(0, 90, 80);

  // Quet bus I2C (IO16=SDA, IO15=SCL) truoc khi giao lai cho LovyanGFX Touch
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Serial.printf("Scanning I2C on SDA=%d, SCL=%d...\n", PIN_I2C_SDA, PIN_I2C_SCL);
  int count = 0;
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      count++;
      Serial.printf("  -> Found I2C 0x%02X", addr);
      if (addr == 0x18) Serial.print(" (ES8311 Audio Codec)");
      if (addr == 0x38) Serial.print(" (FT6336G Touch)");
      if (addr == 0x44 || addr == 0x45) Serial.print(" (SHT3x Temp/Humid)");
      if (addr == 0x23) Serial.print(" (BH1750 Light)");
      if (addr == 0x76 || addr == 0x77) Serial.print(" (BME280)");
      Serial.println();
    }
  }
  if (count == 0) Serial.println("  -> No I2C device found!");
  audioInitEs8311OnWire();
  Wire.end(); // Giai phong I2C port 0 de LovyanGFX quan ly FT6336G on dinh
}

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
  Serial.print("[NTP] Dong bo thoi gian UTC cho TLS X.509");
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
  doc["ssid"] = WiFi.SSID();
  doc["tls"] = "mTLS-8883";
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
  doc["sensorsConnected"] = g_lastReading.valid;
  doc["online"] = true;
  doc["source"] = source;
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_STATE, out.c_str());
}

void publishTelemetry() {
  if (!g_lastReading.hasTempHumid) {
    Serial.printf("[SENSOR] Chua gan cam bien roi (Light=%s, Fan=%s, Mode=%s)\n",
                  g_lightOn ? "ON" : "OFF", g_fanOn ? "ON" : "OFF", g_mode.c_str());
    return;
  }

  Serial.printf("[SENSOR] T=%.1f C | H=%.1f %% | Lux=%d | PIR=%d | Light=%s | Fan=%s | Mode=%s\n",
                g_lastReading.temp, g_lastReading.humid, g_lastReading.lux, g_lastReading.motion,
                g_lightOn ? "ON" : "OFF", g_fanOn ? "ON" : "OFF", g_mode.c_str());

  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["temp"] = roundf(g_lastReading.temp * 10.0f) / 10.0f;
  doc["humid"] = roundf(g_lastReading.humid * 10.0f) / 10.0f;
  doc["lux"] = g_lastReading.lux;
  doc["motion"] = g_lastReading.motion;
  doc["light"] = g_lightOn;
  doc["fan"] = g_fanOn;
  doc["mode"] = g_mode;
  doc["mock"] = (USE_MOCK_SENSORS == 1);
  doc["ts"] = currentEpochSec();

  String out;
  serializeJson(doc, out);
  mqttClient.publish(TOPIC_TELEMETRY, out.c_str());
  Serial.printf("[MQTT PUB] %s -> %s\n", TOPIC_TELEMETRY, out.c_str());
}

void publishAlertIfNeeded() {
  if (!g_lastReading.hasTempHumid || g_lastReading.temp < g_tempThreshold) return;
  if (millis() - g_lastAlertMs < 20000UL) return;
  g_lastAlertMs = millis();

  if (!mqttClient.connected()) return;
  JsonDocument doc;
  doc["schemaVersion"] = SCHEMA_VERSION;
  doc["deviceId"] = DEVICE_ID;
  doc["type"] = "OVER_TEMP";
  doc["severity"] = "warning";
  doc["value"] = roundf(g_lastReading.temp * 10.0f) / 10.0f;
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

  Serial.printf("[MQTT SUB] %s -> %s\n", topic, msg.c_str());
  JsonDocument doc;
  if (deserializeJson(doc, msg) != DeserializationError::Ok) return;

  // Nhan phan hoi ket qua giong noi tu Local Whisper (100% MQTTS 8883 mTLS)
  if (strcmp(topic, TOPIC_VOICE_REPLY) == 0) {
    String transcript = doc["transcript"] | "";
    String replyCode = doc["reply_code"] | "UNKNOWN";
    g_voiceState = VOICE_IDLE;
    g_lastSpokenText = transcript.length() > 0 ? toLcdAscii(transcript) : String("Khong nghe ro");
    g_voiceBannerText = "";
    g_voiceBannerUntilMs = 0;
    g_needsRedraw = true;
    Serial.printf("[VOICE REPLY] code=%s | text=%s\n", replyCode.c_str(), g_lastSpokenText.c_str());

    if (replyCode == "UNKNOWN" || replyCode == "NO_SPEECH" ||
        replyCode == "STT_UNAVAILABLE" || replyCode == "DEVICE_OFFLINE") {
      g_pendingVoiceChime = 2;
    } else {
      g_pendingVoiceChime = 1;
    }
    return;
  }

  // Nhan cau hinh nguong chung tu MQTTS retained topic smartroom/config (khong can HTTP)
  if (strcmp(topic, TOPIC_CONFIG) == 0) {
    if (doc["tempThreshold"].is<float>() || doc["tempThreshold"].is<int>()) {
      g_tempThreshold = doc["tempThreshold"].as<float>();
    }
    if (doc["luxThreshold"].is<int>()) g_luxThreshold = doc["luxThreshold"].as<int>();
    if (doc["pirTimeoutSec"].is<int>()) g_pirTimeoutSec = doc["pirTimeoutSec"].as<int>();
    if (doc["mode"].is<const char*>()) {
      String m = doc["mode"].as<const char*>();
      if (m == "AUTO" || m == "MANUAL") g_mode = m;
    }
    Serial.printf("[MQTTS CONFIG] T>=%.1fC, Lux<%d, PIR=%ds, Mode=%s\n",
                  g_tempThreshold, g_luxThreshold, g_pirTimeoutSec, g_mode.c_str());
    g_needsRedraw = true;
    return;
  }

  // Nhan du lieu cam bien & trang thai tu Nut 2 (esp32-sensor-01) — KHONG publish nguoc tranh echo
  if (strcmp(topic, SENSOR_NODE_TELEMETRY) == 0) {
    g_lastRemoteSensorMs = millis();
    if (doc["temp"].is<float>() || doc["temp"].is<int>()) {
      g_lastReading.temp = doc["temp"].as<float>();
      g_lastReading.hasTempHumid = true;
      g_lastReading.valid = true;
    }
    if (doc["humid"].is<float>() || doc["humid"].is<int>()) {
      g_lastReading.humid = doc["humid"].as<float>();
    }
    if (!doc["lux"].isNull() && (doc["lux"].is<int>() || doc["lux"].is<float>())) {
      g_lastReading.lux = doc["lux"].as<int>();
      g_lastReading.hasLux = true;
    } else {
      g_lastReading.lux = -1;
      g_lastReading.hasLux = false;
    }
    if (!doc["motion"].isNull() && doc["motion"].is<int>()) {
      g_lastReading.motion = doc["motion"].as<int>();
      g_lastReading.hasPir = true;
    }
    if (doc["light"].is<bool>()) g_lightOn = doc["light"].as<bool>();
    if (doc["fan"].is<bool>()) g_fanOn = doc["fan"].as<bool>();
    if (doc["mode"].is<const char*>()) {
      String m = doc["mode"].as<const char*>();
      if (m == "AUTO" || m == "MANUAL") g_mode = m;
    }
    halApplyActuators(g_lightOn, g_fanOn);
    updateStatusRgb();
    g_needsRedraw = true;
    return;
  }

  if (strcmp(topic, SENSOR_NODE_STATE) == 0) {
    if (doc["online"].is<bool>() && !doc["online"].as<bool>()) return;
    if (doc["light"].is<bool>()) g_lightOn = doc["light"].as<bool>();
    if (doc["fan"].is<bool>()) g_fanOn = doc["fan"].as<bool>();
    if (doc["mode"].is<const char*>()) {
      String m = doc["mode"].as<const char*>();
      if (m == "AUTO" || m == "MANUAL") g_mode = m;
    }
    halApplyActuators(g_lightOn, g_fanOn);
    updateStatusRgb();
    g_needsRedraw = true;
    return;
  }

  // Ch2 tr. 58: Khu trung lap lenh QoS 1 bang cmdId
  if (doc["cmdId"].is<const char*>()) {
    String cmdId = doc["cmdId"].as<const char*>();
    if (cmdId.length() > 0 && cmdId == g_lastCmdId) {
      Serial.printf("[MQTT] Bo qua cmdId trung lap: %s\n", cmdId.c_str());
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

  halApplyActuators(g_lightOn, g_fanOn);
  updateStatusRgb();
  publishState(doc["source"] | "web");
  g_needsRedraw = true;
}

bool hasAnyWifiProfile() {
  for (int i = 0; i < WIFI_PROFILE_COUNT; i++) {
    if (WIFI_PROFILES[i].ssid && strlen(WIFI_PROFILES[i].ssid) > 0) return true;
  }
  return false;
}

void resolveBrokerIp() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!g_mdnsStarted) {
    if (MDNS.begin(DEVICE_ID)) {
      g_mdnsStarted = true;
      Serial.printf("[mDNS] Started responder as %s.local\n", DEVICE_ID);
    } else {
      Serial.println("[mDNS] Failed to start responder");
    }
  }

  IPAddress resolved(0, 0, 0, 0);
  if (g_mdnsStarted) {
    Serial.printf("[mDNS] Querying %s.local...\n", MQTT_MDNS_HOST);
    resolved = MDNS.queryHost(MQTT_MDNS_HOST, 1500);
  }

  if (resolved != IPAddress(0, 0, 0, 0)) {
    g_brokerIp = resolved;
    Serial.printf("[mDNS] Resolved %s.local -> %s\n", MQTT_MDNS_HOST, g_brokerIp.toString().c_str());
  } else if (g_activeProfileIdx >= 0 && g_activeProfileIdx < WIFI_PROFILE_COUNT &&
             WIFI_PROFILES[g_activeProfileIdx].fallbackBrokerIp &&
             g_brokerIp.fromString(WIFI_PROFILES[g_activeProfileIdx].fallbackBrokerIp)) {
    Serial.printf("[mDNS] Khong tim thay, dung fallbackBrokerIp: %s\n", g_brokerIp.toString().c_str());
  } else {
    g_brokerIp = IPAddress(0, 0, 0, 0);
    Serial.println("[mDNS] Chua xac dinh duoc IP Broker.");
  }

  if (g_brokerIp != IPAddress(0, 0, 0, 0)) {
    mqttClient.setServer(g_brokerIp, MQTT_PORT);
  }
}

bool tryConnectProfile(int idx, unsigned long timeoutMs) {
  const WifiNetProfile& p = WIFI_PROFILES[idx];
  if (!p.ssid || strlen(p.ssid) == 0) return false;
  WiFi.disconnect(false, false);
  delay(80);
  if (p.pass && strlen(p.pass) > 0) {
    WiFi.begin(p.ssid, p.pass);
  } else {
    WiFi.begin(p.ssid);
  }
  Serial.printf("[WiFi] Connecting to %s", p.ssid);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < timeoutMs) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    g_activeProfileIdx = idx;
    g_ntpSynced = false;
    g_mqttFailCount = 0;
    Serial.printf("[WiFi] Connected to %s, IP: %s\n",
                  WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
    return true;
  }
  return false;
}

bool connectBestWifi() {
  if (!hasAnyWifiProfile()) return false;
  Serial.println("[WiFi] Scanning for known networks...");
  int n = WiFi.scanNetworks(false, false);
  int bestIdx = -1;
  int bestRssi = -999;

  for (int i = 0; i < n; i++) {
    String foundSsid = WiFi.SSID(i);
    int rssi = WiFi.RSSI(i);
    for (int j = 0; j < WIFI_PROFILE_COUNT; j++) {
      if (WIFI_PROFILES[j].ssid && strlen(WIFI_PROFILES[j].ssid) > 0 &&
          foundSsid == WIFI_PROFILES[j].ssid && rssi > bestRssi) {
        bestRssi = rssi;
        bestIdx = j;
      }
    }
  }
  WiFi.scanDelete();

  if (bestIdx >= 0) {
    Serial.printf("[WiFi] Strongest known: %s (%d dBm)\n", WIFI_PROFILES[bestIdx].ssid, bestRssi);
    if (tryConnectProfile(bestIdx, 9000UL)) {
      resolveBrokerIp();
      syncNtpTime();
      return true;
    }
  }

  for (int j = 0; j < WIFI_PROFILE_COUNT; j++) {
    if (j == bestIdx) continue;
    if (tryConnectProfile(j, 7000UL)) {
      resolveBrokerIp();
      syncNtpTime();
      return true;
    }
  }

  Serial.println("[WiFi] Chua ket noi duoc mang nao trong WIFI_PROFILES[], se thu lai sau.");
  return false;
}

void setupNetwork() {
  g_wifiConfigured = hasAnyWifiProfile();
  if (!g_wifiConfigured) {
    Serial.println("[WiFi] WIFI_PROFILES dang de trong -> Chay che do LOCAL DEMO.");
    return;
  }

  // Cau hinh TLS X.509 & mTLS doi chieu SAN DNS:tuf15.local (TUYET DOI KHONG dung setInsecure() — Ch4 tr. 53)
  wifiClient.configureMtls(MQTT_TLS_HOSTNAME, MQTT_CA_CERT, MQTT_CLIENT_CERT, MQTT_CLIENT_KEY);
  mqttClient.setCallback(mqttCallback);
  mqttClient.setBufferSize(4608); // Du gui goi PCM 3840 byte qua MQTTS 8883

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);
  connectBestWifi();
}

void maintainMqtt() {
  if (!g_wifiConfigured) return;

  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - g_lastWifiRetryMs >= 15000UL) {
      g_lastWifiRetryMs = millis();
      Serial.println("[WiFi] Mat ket noi, dang quet lai WIFI_PROFILES[]...");
      connectBestWifi();
      g_needsRedraw = true;
    }
    return;
  }

  if (g_brokerIp == IPAddress(0, 0, 0, 0)) {
    resolveBrokerIp();
    if (g_brokerIp == IPAddress(0, 0, 0, 0)) return;
  }

  if (!g_ntpSynced) {
    syncNtpTime();
  }

  if (!mqttClient.connected()) {
    if (millis() - g_lastMqttRetryMs >= 4000UL) {
      g_lastMqttRetryMs = millis();
      String cid = String("es3c28p_") + String((uint32_t)esp_random(), HEX);
      const char* lwtPayload = "{\"schemaVersion\":1,\"deviceId\":\"" DEVICE_ID "\",\"online\":false,\"source\":\"lwt\"}";
      if (mqttClient.connect(cid.c_str(), nullptr, nullptr, TOPIC_STATE, 1, false, lwtPayload)) {
        g_mqttFailCount = 0;
        Serial.printf("[MQTTS] Connected securely to %s:%d (mTLS, SNI=%s)!\n",
                      g_brokerIp.toString().c_str(), MQTT_PORT, MQTT_TLS_HOSTNAME);
        mqttClient.subscribe(TOPIC_CMD, 1);
        mqttClient.subscribe(TOPIC_CONFIG, 1);
        mqttClient.subscribe(TOPIC_VOICE_REPLY, 1);
        mqttClient.subscribe(SENSOR_NODE_TELEMETRY, 1);
        mqttClient.subscribe(SENSOR_NODE_STATE, 1);
        publishMeta();
        publishState("boot");
        g_lastHeartbeatMs = millis();
        g_needsRedraw = true;
      } else {
        g_mqttFailCount++;
        Serial.printf("[MQTTS] Connect failed (%s:%d), rc=%d (fail=%d)\n",
                      g_brokerIp.toString().c_str(), MQTT_PORT, mqttClient.state(), g_mqttFailCount);
        if (g_mqttFailCount >= 3) {
          g_mqttFailCount = 0;
          resolveBrokerIp();
        }
      }
    }
  } else {
    mqttClient.loop();
  }
}

// ============================================================================
// 4. VE GIAO DIEN TOUCH 240x320 BANG LOVYANGFX
// ============================================================================
void drawButton(const TouchRect& r, const char* title, const char* sub, uint16_t fill, uint16_t border) {
  lcd.fillRoundRect(r.x, r.y, r.w, r.h, 8, fill);
  lcd.drawRoundRect(r.x, r.y, r.w, r.h, 8, border);
  lcd.setTextDatum(MC_DATUM);
  lcd.setTextColor(cText(), fill);
  if (sub && strlen(sub) > 0) {
    lcd.setTextSize(1.5);
    lcd.drawString(title, r.x + r.w / 2, r.y + r.h / 2 - 10);
    lcd.setTextSize(1.2);
    lcd.setTextColor(cMuted(), fill);
    lcd.drawString(sub, r.x + r.w / 2, r.y + r.h / 2 + 12);
  } else {
    lcd.setTextSize(1.5);
    lcd.drawString(title, r.x + r.w / 2, r.y + r.h / 2);
  }
}

void drawSensorCard(int x, int y, int w, int h, const char* label, const String& value, bool alert) {
  uint16_t bg = alert ? lcd.color565(58, 28, 16) : cCard();
  uint16_t bd = alert ? cWarn() : cBorder();
  lcd.fillRoundRect(x, y, w, h, 8, bg);
  lcd.drawRoundRect(x, y, w, h, 8, bd);

  lcd.setTextDatum(TL_DATUM);
  lcd.setTextSize(1.1);
  lcd.setTextColor(cMuted(), bg);
  lcd.drawString(label, x + 8, y + 7);

  lcd.setTextSize(2.0);
  lcd.setTextColor(alert ? lcd.color565(253, 186, 116) : cText(), bg);
  lcd.drawString(value, x + 8, y + 25);
}

void drawDashboard() {
  static bool uiInit = false;
  static int prevWakeKey = -1;
  static bool prevOnline = false;
  static String prevTempText = "";
  static bool prevOverTemp = false;
  static String prevHumidText = "";
  static String prevLuxText = "";
  static String prevPirText = "";
  static bool prevLightOn = false;
  static bool prevFanOn = false;
  static bool prevIsAuto = false;
  static String prevFooterStr = "";

  // Tinh toan gia tri hien tai truoc khi cham vao SPI/LCD
  int wakeKey = ((int)g_voiceState << 2) | (g_wakeReady ? 2 : 0) | (g_wakeEnabled ? 1 : 0);
  bool isOnline = mqttClient.connected();
  bool overTemp = g_lastReading.hasTempHumid && (g_lastReading.temp >= g_tempThreshold);
  String tempText = g_lastReading.hasTempHumid ? (String(g_lastReading.temp, 1) + " C") : String("--.- C");
  String humidText = g_lastReading.hasTempHumid ? (String(g_lastReading.humid, 1) + " %") : String("--.- %");
  String luxText = g_lastReading.hasLux ? (String(g_lastReading.lux) + " lx") : String("--- lx");
  String pirText = g_lastReading.hasPir ? String(g_lastReading.motion ? "CO" : "KHONG") : String("Chua co");
  bool isAuto = (g_mode == "AUTO");

  String footerStr;
  if (g_voiceState == VOICE_RECORDING) {
    footerStr = "Dang nghe...";
  } else if (g_voiceState == VOICE_PROCESSING) {
    footerStr = "Dang xu ly...";
  } else if (g_voiceBannerText.length() > 0 && millis() < g_voiceBannerUntilMs) {
    footerStr = g_voiceBannerText;
  } else {
    footerStr = g_lastSpokenText;
  }
  bool footerHi = (g_voiceState == VOICE_RECORDING || g_voiceState == VOICE_PROCESSING);

  bool dWake   = !uiInit || (wakeKey != prevWakeKey);
  bool dNet    = !uiInit || (isOnline != prevOnline);
  bool dTemp   = !uiInit || (tempText != prevTempText) || (overTemp != prevOverTemp);
  bool dHumid  = !uiInit || (humidText != prevHumidText);
  bool dLux    = !uiInit || (luxText != prevLuxText);
  bool dPir    = !uiInit || (pirText != prevPirText);
  bool dLight  = !uiInit || (g_lightOn != prevLightOn);
  bool dFan    = !uiInit || (g_fanOn != prevFanOn);
  bool dMode   = !uiInit || (isAuto != prevIsAuto);
  bool dFooter = !uiInit || (footerStr != prevFooterStr);

  if (!dWake && !dNet && !dTemp && !dHumid && !dLux && !dPir && !dLight && !dFan && !dMode && !dFooter) {
    return;
  }

  lcd.startWrite();

  if (!uiInit) {
    lcd.fillScreen(cBg());
    lcd.fillRect(0, 0, 240, 38, cCard());
    lcd.drawFastHLine(0, 38, 240, cBorder());
  }

  if (dWake) {
    bool wakeActive = g_wakeReady && g_wakeEnabled;
    uint16_t wkFill = cBg();
    uint16_t wkBorder = cBorder();
    uint16_t wkTextColor = cMuted();
    const char* wkLabel = g_wakeReady ? "ALEXA" : "NO AI";
    if (g_voiceState == VOICE_RECORDING) {
      wkFill = cWarn();
      wkBorder = lcd.color565(253, 186, 116);
      wkTextColor = cText();
      wkLabel = "NGHE...";
    } else if (g_voiceState == VOICE_PROCESSING) {
      wkFill = lcd.color565(20, 74, 82);
      wkBorder = cTealHi();
      wkTextColor = cText();
      wkLabel = "XU LY...";
    } else if (wakeActive) {
      wkFill = cTeal();
      wkBorder = cTealHi();
      wkTextColor = cText();
    }
    lcd.fillRoundRect(BTN_WAKE.x, BTN_WAKE.y, BTN_WAKE.w, BTN_WAKE.h, 6, wkFill);
    lcd.drawRoundRect(BTN_WAKE.x, BTN_WAKE.y, BTN_WAKE.w, BTN_WAKE.h, 6, wkBorder);
    lcd.setTextDatum(MC_DATUM);
    lcd.setTextSize(1.1);
    lcd.setTextColor(wkTextColor, wkFill);
    lcd.drawString(wkLabel, BTN_WAKE.x + BTN_WAKE.w / 2, BTN_WAKE.y + BTN_WAKE.h / 2);
    prevWakeKey = wakeKey;
  }

  if (dNet) {
    lcd.fillRect(180, 2, 58, 34, cCard());
    uint16_t netColor = isOnline ? cTealHi() : cWarn();
    lcd.fillCircle(isOnline ? 200 : 192, 19, 4, netColor);
    lcd.setTextDatum(MR_DATUM);
    lcd.setTextSize(1.2);
    lcd.setTextColor(netColor, cCard());
    lcd.drawString(isOnline ? "ON" : "OFF", 230, 19);
    prevOnline = isOnline;
  }

  if (dTemp) {
    drawSensorCard(10, 48, 106, 54, "Nhiet do", tempText, overTemp);
    prevTempText = tempText;
    prevOverTemp = overTemp;
  }
  if (dHumid) {
    drawSensorCard(124, 48, 106, 54, "Do am", humidText, false);
    prevHumidText = humidText;
  }
  if (dLux) {
    drawSensorCard(10, 110, 106, 54, "Anh sang", luxText, false);
    prevLuxText = luxText;
  }
  if (dPir) {
    drawSensorCard(124, 110, 106, 54, "Chuyen dong", pirText, false);
    prevPirText = pirText;
  }

  if (dLight) {
    drawButton(BTN_LIGHT,
               g_lightOn ? "DEN: ON" : "DEN: OFF",
               "",
               g_lightOn ? cTeal() : cCard(),
               g_lightOn ? cTealHi() : cBorder());
    prevLightOn = g_lightOn;
  }
  if (dFan) {
    drawButton(BTN_FAN,
               g_fanOn ? "QUAT: ON" : "QUAT: OFF",
               "",
               g_fanOn ? cTeal() : cCard(),
               g_fanOn ? cTealHi() : cBorder());
    prevFanOn = g_fanOn;
  }
  if (dMode) {
    drawButton(BTN_MODE,
               isAuto ? "CHE DO: TU DONG" : "CHE DO: THU CONG",
               "",
               isAuto ? lcd.color565(20, 74, 82) : lcd.color565(82, 46, 20),
               isAuto ? cTealHi() : cWarn());
    prevIsAuto = isAuto;
  }

  if (dFooter) {
    lcd.fillRect(0, 292, 240, 28, cBg());
    if (footerStr.length() > 0) {
      lcd.setTextDatum(MC_DATUM);
      lcd.setTextSize(1.0);
      lcd.setTextColor(footerHi ? cTealHi() : cMuted(), cBg());
      lcd.drawString(footerStr, 120, 304);
    }
    prevFooterStr = footerStr;
  }

  uiInit = true;
  lcd.endWrite();
}

void runVoiceCaptureAndSend() {
  wakeWordPause();
  if (!mqttClient.connected()) {
    g_voiceBannerText = "MQTT chua ket noi";
    g_voiceBannerUntilMs = millis() + 4000UL;
    audioChimeError();
    g_needsRedraw = true;
    wakeWordResume();
    return;
  }
  if (!audioIsReady()) {
    g_voiceBannerText = "Mic ES8311 chua san sang";
    g_voiceBannerUntilMs = millis() + 4000UL;
    g_needsRedraw = true;
    wakeWordResume();
    return;
  }

  int16_t* recBuf = audioGetRecBuffer();
  g_voiceState = VOICE_RECORDING;
  drawDashboard();

  // Phat am bao bat dau (doi 80ms de mic khong thu lai tieng bip)
  audioChimeStart();
  delay(80);
  // Xa khung dem I2S cu va do do on nen (adaptive VAD threshold)
  static int16_t discardBuf[AUDIO_FRAME_SAMPLES];
  int baselineRms = audioReadMicFrame(discardBuf, AUDIO_FRAME_SAMPLES);
  int vadThresh = baselineRms * 2 + 120;
  if (vadThresh < 220) vadThresh = 220;
  if (vadThresh > 2200) vadThresh = 2200;

  size_t totalSamples = 0;
  int peakRms = 0;
  bool speechDetected = false;
  unsigned long lastVoiceMs = millis();
  unsigned long startMs = millis();

  while (totalSamples + AUDIO_FRAME_SAMPLES <= AUDIO_MAX_SAMPLES) {
    int rms = audioReadMicFrame(recBuf + totalSamples, AUDIO_FRAME_SAMPLES);
    totalSamples += AUDIO_FRAME_SAMPLES;
    if (rms > peakRms) peakRms = rms;
    mqttClient.loop();

    if (rms > vadThresh) {
      speechDetected = true;
      lastVoiceMs = millis();
    }

    // Dung som neu nguoi dung cham vao o NGHE... o goc tren trai (sau toi thieu 600ms)
    uint16_t tx = 0, ty = 0;
    if ((millis() - startMs > 600UL) && lcd.getTouch(&tx, &ty) && BTN_WAKE.contains(tx, ty)) {
      g_lastTouchMs = millis();
      break;
    }

    // Tu dong dung neu da nghe thay tieng noi va im lang 0.95 giay (toi thieu 1.0s)
    if (speechDetected && (millis() - startMs >= 1000UL) && (millis() - lastVoiceMs >= 950UL)) {
      break;
    }
  }

  audioChimeStop();
  g_voiceState = VOICE_PROCESSING;
  g_voiceProcessingStartMs = millis();
  drawDashboard();

  const size_t totalBytes = totalSamples * sizeof(int16_t);
  const size_t chunkSize = 3840;
  String startMeta = String("{\"sampleRate\":") + AUDIO_SAMPLE_RATE + ",\"bytes\":" + (unsigned)totalBytes + "}";
  mqttClient.publish(TOPIC_VOICE_START, startMeta.c_str());

  size_t sentBytes = 0;
  size_t chunks = 0;
  const uint8_t* rawPtr = (const uint8_t*)recBuf;
  while (sentBytes < totalBytes) {
    size_t n = min(chunkSize, totalBytes - sentBytes);
    mqttClient.publish(TOPIC_VOICE_CHUNK, rawPtr + sentBytes, n);
    sentBytes += n;
    chunks++;
    mqttClient.loop();
    delay(8);
  }

  String endMeta = String("{\"bytes\":") + (unsigned)totalBytes + ",\"chunks\":" + (unsigned)chunks + "}";
  mqttClient.publish(TOPIC_VOICE_END, endMeta.c_str());
  Serial.printf("[VOICE] Sent %u bytes (%u chunks, baseRms=%d, vad=%d, peakRms=%d, speech=%d)\n",
                (unsigned)totalBytes, (unsigned)chunks, baselineRms, vadThresh, peakRms, speechDetected ? 1 : 0);
  wakeWordResume();
}

void handleTouch() {
  uint16_t tx = 0, ty = 0;
  if (!lcd.getTouch(&tx, &ty)) return;
  if (millis() - g_lastTouchMs < 280UL) return;
  g_lastTouchMs = millis();

  Serial.printf("[TOUCH] x=%u, y=%u\n", tx, ty);

  if (BTN_WAKE.contains(tx, ty)) {
    if (g_wakeReady) {
      wakeWordSetEnabled(!g_wakeEnabled);
      g_voiceBannerText = g_wakeEnabled ? "Alexa: BAT" : "Alexa: TAT";
      g_voiceBannerUntilMs = millis() + 2000UL;
      g_needsRedraw = true;
    }
  } else if (BTN_LIGHT.contains(tx, ty)) {
    g_lightOn = !g_lightOn;
    g_mode = "MANUAL";
    halApplyActuators(g_lightOn, g_fanOn);
    updateStatusRgb();
    publishState("touch");
    g_needsRedraw = true;
  } else if (BTN_FAN.contains(tx, ty)) {
    g_fanOn = !g_fanOn;
    g_mode = "MANUAL";
    halApplyActuators(g_lightOn, g_fanOn);
    updateStatusRgb();
    publishState("touch");
    g_needsRedraw = true;
  } else if (BTN_MODE.contains(tx, ty)) {
    g_mode = (g_mode == "AUTO") ? "MANUAL" : "AUTO";
    publishState("touch");
    g_needsRedraw = true;
  }
}

void updateAutoLogic() {
  if (g_mode != "AUTO" || !g_lastReading.valid) return;

  if (g_lastReading.hasPir && g_lastReading.motion == 1) {
    g_lastMotionSeenMs = millis();
  }

  bool nextFan = g_lastReading.hasTempHumid
                   ? (g_lastReading.temp >= g_tempThreshold)
                   : g_fanOn;
  bool presenceActive = g_lastReading.hasPir &&
                        ((g_lastReading.motion == 1) ||
                         (millis() - g_lastMotionSeenMs < (unsigned long)g_pirTimeoutSec * 1000UL));
  bool nextLight = (g_lastReading.hasLux && g_lastReading.hasPir)
                     ? (presenceActive && (g_lastReading.lux < g_luxThreshold))
                     : g_lightOn;

  if (nextFan != g_fanOn || nextLight != g_lightOn) {
    g_fanOn = nextFan;
    g_lightOn = nextLight;
    halApplyActuators(g_lightOn, g_fanOn);
    updateStatusRgb();
    publishState("auto");
    g_needsRedraw = true;
  }
}

// ============================================================================
// 5. SETUP & LOOP
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.printf("[SYS] Reset reason: %d\n", (int)esp_reset_reason());

  // Tat mach khuech dai loa ES8311 luc khoi dong (PA_EN muc HIGH = mute)
  pinMode(PIN_AUDIO_PA_EN, OUTPUT);
  digitalWrite(PIN_AUDIO_PA_EN, HIGH);

  halInitActuators();
  audioStartI2S(); // Bat I2S phat MCLK truoc khi cau hinh thanh ghi ES8311 trong self-test
  runHardwareSelfTest();

  lcd.init();
  lcd.setRotation(0); // Man hinh doc 240x320
  lcd.setBrightness(185);

  audioProbeMicRms();
  audioChimeBoot();
  wakeWordInit();

  setupNetwork();
  g_lastMotionSeenMs = millis();
  updateStatusRgb();
  drawDashboard();
}

void loop() {
  maintainMqtt();
  handleTouch();

  if (g_pendingVoiceChime != 0) {
    int chime = g_pendingVoiceChime;
    g_pendingVoiceChime = 0;
    if (g_needsRedraw) {
      g_needsRedraw = false;
      drawDashboard();
    }
    wakeWordPause();
    if (chime == 1) {
      audioChimeOk();
    } else {
      audioChimeError();
    }
    wakeWordResume();
  }

  if (g_voiceState == VOICE_IDLE && wakeWordConsumeDetected()) {
    runVoiceCaptureAndSend();
  }

  if (g_voiceState == VOICE_PROCESSING && (millis() - g_voiceProcessingStartMs >= 15000UL)) {
    g_voiceState = VOICE_IDLE;
    g_voiceBannerText = "Het gio phan hoi";
    g_voiceBannerUntilMs = millis() + 4000UL;
    audioChimeError();
    g_needsRedraw = true;
  }

  if (g_voiceBannerText.length() > 0 && millis() >= g_voiceBannerUntilMs) {
    g_voiceBannerText = "";
    g_needsRedraw = true;
  }

  bool remoteFresh = (g_lastRemoteSensorMs > 0) && (millis() - g_lastRemoteSensorMs < 15000UL);
  if (mqttClient.connected() && (!g_lastReading.hasTempHumid || remoteFresh) &&
      (millis() - g_lastHeartbeatMs >= 5000UL)) {
    g_lastHeartbeatMs = millis();
    publishState("heartbeat");
  }

  if (g_lastSensorMs == 0 || (millis() - g_lastSensorMs >= 3000UL)) {
    g_lastSensorMs = millis();
    if (!remoteFresh) {
      g_lastReading = halReadSensors();
      updateAutoLogic();
      updateStatusRgb();
      publishTelemetry();
      publishAlertIfNeeded();
      g_needsRedraw = true;
    }
  }

  if (g_needsRedraw) {
    g_needsRedraw = false;
    drawDashboard();
  }

  delay(15);
}
