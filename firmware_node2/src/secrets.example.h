#pragma once

// Copy tep nay thanh secrets.h va dien danh sach mang Wi-Fi (chi dung mang 2.4 GHz co mat khau).
// Mach se tu quet va chon mang co song manh nhat trong WIFI_PROFILES[].
// Neu de WIFI_PROFILES[] rong (""), mach se chi doc Serial cuc bo.
struct WifiNetProfile {
  const char* ssid;
  const char* pass;
  const char* fallbackBrokerIp; // Dung khi mang chan mDNS (tuf15.local)
};

#define MQTT_MDNS_HOST    "tuf15"
#define MQTT_TLS_HOSTNAME "tuf15.local"
#define MQTT_PORT         8883

static const WifiNetProfile WIFI_PROFILES[] = {
  // Vi du mang o nha:
  { "", "", "192.168.1.100" },
  // Vi du Hotspot 2.4 GHz tren dien thoai (them neu can):
  // { "iPhone-Hotspot", "mat_khau_hotspot", "172.20.10.2" },
};
static const int WIFI_PROFILE_COUNT = sizeof(WIFI_PROFILES) / sizeof(WIFI_PROFILES[0]);
