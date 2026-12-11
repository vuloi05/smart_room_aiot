/**
 * Gia lap thiet bi ESP32-S3 ES3C28P chay doc lap de kiem thu Backend & Web:
 * - Goi GET /api/config luc khoi dong
 * - Ket noi MQTT broker (room/telemetry, room/command, room/state, room/alert)
 * - Mo phong che do AUTO/MANUAL khi nhiet do hoac anh sang thay doi
 */
import mqtt from 'mqtt';

const API_URL = process.env.API_URL || 'http://127.0.0.1:3000';
const MQTT_URL = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
const DEVICE_ID = 'es3c28p-01';

let config = { tempThreshold: 30.0, luxThreshold: 120, pirTimeoutSec: 15, mode: 'AUTO' };
let light = false;
let fan = false;
let mode = 'AUTO';
let step = 0;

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

const client = mqtt.connect(MQTT_URL, { clientId: `mock_${DEVICE_ID}_${Date.now()}` });

function publishState(source = 'auto') {
  client.publish(
    'room/state',
    JSON.stringify({ deviceId: DEVICE_ID, light, fan, mode, source, ts: Math.floor(Date.now() / 1000) })
  );
}

client.on('connect', () => {
  console.log('[MockESP32] Connected to MQTT:', MQTT_URL);
  client.subscribe('room/command');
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
    client.publish('room/telemetry', JSON.stringify(telemetry));
    console.log('[MockESP32] PUB room/telemetry:', JSON.stringify(telemetry));
  }, 3000);
});

client.on('message', (topic, buf) => {
  if (topic !== 'room/command') return;
  try {
    const cmd = JSON.parse(buf.toString('utf8'));
    console.log('[MockESP32] SUB room/command:', cmd);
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
