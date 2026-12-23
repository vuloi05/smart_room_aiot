#pragma once
// Sao chep hoac sinh tu dong tep certs.h bang lenh:
//   ./infra/mosquitto/gen_certs.sh
// LUU Y: KHONG commit firmware/src/certs.h hay bat ky tep *.key nao len Git!
#include <pgmspace.h>

static const char MQTT_CA_CERT[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_INTERNAL_CA_CERT
-----END CERTIFICATE-----
)EOF";

static const char MQTT_CLIENT_CERT[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_ES3C28P_CLIENT_CERT
-----END CERTIFICATE-----
)EOF";

static const char MQTT_CLIENT_KEY[] PROGMEM = R"EOF(
-----BEGIN PRIVATE KEY-----
REPLACE_WITH_ES3C28P_CLIENT_KEY
-----END PRIVATE KEY-----
)EOF";
