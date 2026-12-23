/**
 * Gia lap thiet bi ESP32-S3 ES3C28P chay doc lap de kiem thu Backend & Web:
 * - Goi GET /api/config luc khoi dong
 * - Ket noi MQTTS 8883 voi xac thuc 2 chieu mTLS (Internal CA + es3c28p-01.crt/.key)
 * - Topic phan cap chuan Ch2 2.4.3: smartroom/<deviceId>/{telemetry,state,cmd,alert,meta}
 * - Mo phong che do AUTO/MANUAL + khu trung cmdId (QoS 1)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mqtt from 'mqtt';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CERT_DIR = path.resolve(__dirname, '../../infra/mosquitto/certs');

const API_URL = process.env.API_URL || 'http://127.0.0.1:3000';
const MQTT_URL = process.env.MQTT_URL || 'mqtts://127.0.0.1:8883';
const DEVICE_ID = process.env.DEVICE_ID || 'es3c28p-01';
const SCHEMA_VERSION = 1;

const TOPIC_TELEMETRY = `smartroom/${DEVICE_ID}/telemetry`;
const TOPIC_STATE = `smartroom/${DEVICE_ID}/state`;
const TOPIC_CMD = `smartroom/${DEVICE_ID}/cmd`;
const TOPIC_META = `smartroom/${DEVICE_ID}/meta`;

let config = { tempThreshold: 30.0, luxThreshold: 120, pirTimeoutSec: 15, mode: 'AUTO' };
let light = false;
let fan = false;
let mode = 'AUTO';
let step = 0;
let lastCmdId = '';

async function loadInitialConfig() {
  try {
    const res = await fetch(`${API_URL}/api/config`);
    if (res.ok) {
      const data = await res.json();
      config = { ...config, ...data };
      mode = config.mode || 'AUTO';
      console.log('[MockESP32] Loaded config from REST API:', config);
    }
  } catch (err) {
    console.warn('[MockESP32] Using default config (API unreachable):', err.message);
  }
}

await loadInitialConfig();

const mqttOpts = {
  clientId: `mock_${DEVICE_ID}_${Date.now()}`,
  will: {
    topic: TOPIC_STATE,
    payload: JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      deviceId: DEVICE_ID,
      online: false,
      source: 'lwt',
      ts: Math.floor(Date.now() / 1000)
    }),
    qos: 1,
    retain: false
  }
};

if (MQTT_URL.startsWith('mqtts://')) {
  const caPath = process.env.MQTT_CA_PATH || path.join(DEFAULT_CERT_DIR, 'ca.crt');
  const certPath = process.env.MQTT_CERT_PATH || path.join(DEFAULT_CERT_DIR, `${DEVICE_ID}.crt`);
  const keyPath = process.env.MQTT_KEY_PATH || path.join(DEFAULT_CERT_DIR, `${DEVICE_ID}.key`);
  mqttOpts.ca = fs.readFileSync(caPath);
  mqttOpts.cert = fs.readFileSync(certPath);
  mqttOpts.key = fs.readFileSync(keyPath);
  mqttOpts.rejectUnauthorized = true;
}

const client = mqtt.connect(MQTT_URL, mqttOpts);

function publishState(source = 'auto') {
  client.publish(
    TOPIC_STATE,
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      deviceId: DEVICE_ID,
      light,
      fan,
      mode,
      online: true,
      sensorsConnected: true,
      source,
      ts: Math.floor(Date.now() / 1000)
    }),
    { qos: 1 }
  );
}

client.on('connect', () => {
  console.log('[MockESP32] Connected to MQTTS:', MQTT_URL);
  client.subscribe(TOPIC_CMD, { qos: 1 });
  client.publish(
    TOPIC_META,
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      deviceId: DEVICE_ID,
      fwVersion: 'mock-2.0.0',
      chip: 'MOCK-ESP32-S3',
      ts: Math.floor(Date.now() / 1000)
    }),
    { qos: 1, retain: true }
  );
  publishState('boot');

  setInterval(() => {
    step += 1;
    const temp = Number((27.5 + 3.5 * Math.sin(step * 0.35)).toFixed(1));
    const humid = Number((60.0 + 6.0 * Math.cos(step * 0.25)).toFixed(1));
    const lux = Math.round(150 + 90 * Math.sin(step * 0.2));
    const motion = step % 4 === 0 ? 0 : 1;

    if (mode === 'AUTO') {
      const nextFan = temp >= config.tempThreshold;
      const nextLight = lux < config.luxThreshold && motion === 1;
      if (nextFan !== fan || nextLight !== light) {
        fan = nextFan;
        light = nextLight;
        publishState('auto');
      }
    }

    const telemetry = {
      schemaVersion: SCHEMA_VERSION,
      deviceId: DEVICE_ID,
      temp,
      humid,
      lux,
      motion,
      light,
      fan,
      mode,
      mock: true,
      ts: Math.floor(Date.now() / 1000)
    };
    client.publish(TOPIC_TELEMETRY, JSON.stringify(telemetry), { qos: 0 });
    console.log(`[MockESP32] PUB ${TOPIC_TELEMETRY}:`, JSON.stringify(telemetry));
  }, 3000);
});

client.on('message', (topic, buf) => {
  if (topic !== TOPIC_CMD) return;
  try {
    const cmd = JSON.parse(buf.toString('utf8'));
    if (cmd.cmdId && cmd.cmdId === lastCmdId) {
      console.log('[MockESP32] Duplicate cmdId ignored:', cmd.cmdId);
      return;
    }
    if (cmd.cmdId) lastCmdId = cmd.cmdId;

    console.log(`[MockESP32] SUB ${TOPIC_CMD}:`, cmd);
    if (typeof cmd.tempThreshold === 'number') config.tempThreshold = cmd.tempThreshold;
    if (typeof cmd.luxThreshold === 'number') config.luxThreshold = cmd.luxThreshold;
    if (typeof cmd.pirTimeoutSec === 'number') config.pirTimeoutSec = cmd.pirTimeoutSec;
    if (cmd.mode === 'AUTO' || cmd.mode === 'MANUAL') mode = cmd.mode;
    if (typeof cmd.light === 'boolean') light = cmd.light;
    if (typeof cmd.fan === 'boolean') fan = cmd.fan;
    publishState(cmd.source || 'web');
  } catch (err) {
    console.error('[MockESP32] Bad command JSON:', err.message);
  }
});
