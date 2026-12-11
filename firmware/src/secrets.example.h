#pragma once

// Copy tep nay thanh secrets.h va dien thong tin mang cua ban.
// Neu de WIFI_SSID rong "", mach se chay o che do giao dien cam ung cuc bo.
#define WIFI_SSID    ""
#define WIFI_PASS    ""

// Dia chi IP may tinh chay Docker Mosquitto & Backend Node.js (hoac domain Cloudflare)
#define MQTT_HOST    "192.168.1.100"
#define MQTT_PORT    1883
#define API_BASE_URL "http://192.168.1.100:3000"
