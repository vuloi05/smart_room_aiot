#!/usr/bin/env bash
# ============================================================================
# Sinh bo chung thu CA noi bo X.509 & mTLS cho Mosquitto (MQTTS 8883)
# Bam sat IT4735 v2026_Ch4 muc 4.4.3 (tr. 46-54)
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERT_DIR="${SCRIPT_DIR}/certs"
FW_CERTS_H="${SCRIPT_DIR}/../../firmware/src/certs.h"

mkdir -p "${CERT_DIR}"

# Build SAN list (Slide Ch4 tr. 48: bat buoc khai bao du DNS va IP trong SAN)
SAN_LIST="DNS:localhost,DNS:mosquitto,DNS:tuf15.local,IP:127.0.0.1,IP:192.168.1.109,IP:100.103.124.60"
if [[ -n "${EXTRA_SAN_IP:-}" ]]; then
  SAN_LIST="${SAN_LIST},IP:${EXTRA_SAN_IP}"
fi

echo "[1/5] Tao Internal CA (SmartRoom-IT4735-Internal-CA)..."
openssl genrsa -out "${CERT_DIR}/ca.key" 2048 2>/dev/null
openssl req -x509 -new -nodes \
  -key "${CERT_DIR}/ca.key" \
  -sha256 -days 3650 \
  -subj "/CN=SmartRoom-IT4735-Internal-CA/O=HUST-IT4735/C=VN" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -out "${CERT_DIR}/ca.crt"

echo "[2/5] Tao Broker Server Cert kem SAN (${SAN_LIST})..."
cat > "${CERT_DIR}/server.ext" <<EOF
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${SAN_LIST}
EOF

openssl genrsa -out "${CERT_DIR}/server.key" 2048 2>/dev/null
openssl req -new \
  -key "${CERT_DIR}/server.key" \
  -subj "/CN=mosquitto/O=SmartRoom-AIoT/C=VN" \
  -out "${CERT_DIR}/server.csr"
openssl x509 -req \
  -in "${CERT_DIR}/server.csr" \
  -CA "${CERT_DIR}/ca.crt" \
  -CAkey "${CERT_DIR}/ca.key" \
  -CAcreateserial \
  -out "${CERT_DIR}/server.crt" \
  -days 825 -sha256 \
  -extfile "${CERT_DIR}/server.ext"
rm -f "${CERT_DIR}/server.csr" "${CERT_DIR}/server.ext"

gen_client_cert() {
  local cn="$1"
  local ext_file="${CERT_DIR}/${cn}.ext"
  cat > "${ext_file}" <<EOF
basicConstraints = CA:FALSE
keyUsage = digitalSignature
extendedKeyUsage = clientAuth
EOF
  openssl genrsa -out "${CERT_DIR}/${cn}.key" 2048 2>/dev/null
  openssl req -new \
    -key "${CERT_DIR}/${cn}.key" \
    -subj "/CN=${cn}/O=SmartRoom-AIoT/C=VN" \
    -out "${CERT_DIR}/${cn}.csr"
  openssl x509 -req \
    -in "${CERT_DIR}/${cn}.csr" \
    -CA "${CERT_DIR}/ca.crt" \
    -CAkey "${CERT_DIR}/ca.key" \
    -CAcreateserial \
    -out "${CERT_DIR}/${cn}.crt" \
    -days 365 -sha256 \
    -extfile "${ext_file}"
  rm -f "${CERT_DIR}/${cn}.csr" "${ext_file}"
}

echo "[3/5] Tao chung thu mTLS rieng cho tung thanh phan..."
gen_client_cert "smartroom-server"
gen_client_cert "es3c28p-01"
gen_client_cert "esp32-sensor-01"

echo "[4/5] Phan quyen file khoa..."
chmod 600 "${CERT_DIR}/ca.key" "${CERT_DIR}/smartroom-server.key" "${CERT_DIR}/es3c28p-01.key" "${CERT_DIR}/esp32-sensor-01.key"
# Docker eclipse-mosquitto:2 chay UID 1883 nen can quyen doc tren server.key, server.crt, ca.crt
chmod 644 "${CERT_DIR}/ca.crt" "${CERT_DIR}/server.crt" "${CERT_DIR}/server.key"
chmod 644 "${CERT_DIR}/smartroom-server.crt" "${CERT_DIR}/es3c28p-01.crt" "${CERT_DIR}/esp32-sensor-01.crt"
# Khoa rieng cua client & CA chi chu so huu duoc doc
chmod 600 "${CERT_DIR}/ca.key" "${CERT_DIR}/smartroom-server.key" "${CERT_DIR}/es3c28p-01.key" "${CERT_DIR}/esp32-sensor-01.key"

echo "[5/5] Sinh firmware/src/certs.h (es3c28p-01) & firmware_node2/src/certs.h (esp32-sensor-01)..."
write_fw_certs_h() {
  local cn="$1"
  local out_file="$2"
  mkdir -p "$(dirname "${out_file}")"
  cat > "${out_file}" <<EOF
#pragma once
// Tep duoc sinh tu dong boi infra/mosquitto/gen_certs.sh (DA GITIGNORE — KHONG COMMIT!)
#include <pgmspace.h>

static const char MQTT_CA_CERT[] PROGMEM = R"EOF(
$(cat "${CERT_DIR}/ca.crt")
)EOF";

static const char MQTT_CLIENT_CERT[] PROGMEM = R"EOF(
$(cat "${CERT_DIR}/${cn}.crt")
)EOF";

static const char MQTT_CLIENT_KEY[] PROGMEM = R"EOF(
$(cat "${CERT_DIR}/${cn}.key")
)EOF";
EOF
  chmod 600 "${out_file}"
}

write_fw_certs_h "es3c28p-01" "${FW_CERTS_H}"
write_fw_certs_h "esp32-sensor-01" "${SCRIPT_DIR}/../../firmware_node2/src/certs.h"

echo "Hoan tat! Bo chung thu da san sang trong ${CERT_DIR}"
echo "Header ESP32-S3 da ghi tai ${FW_CERTS_H}"
echo "Header ESP32 DevKitV1 da ghi tai ${SCRIPT_DIR}/../../firmware_node2/src/certs.h"
