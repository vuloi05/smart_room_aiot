import fs from 'fs';
import crypto from 'crypto';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import mqtt from 'mqtt';
import { WebSocketServer } from 'ws';
import {
  TelemetryLog,
  DeviceState,
  RoomConfig,
  Alert,
  VoiceLog,
  AuditLog,
  Schedule,
  AuthUser
} from './models.js';
import {
  initAuthSystem,
  verifyPassword,
  hashPassword,
  signToken,
  verifyToken,
  requireAuth,
  requireRole,
  generateTotpSecret,
  verifyTotpCode,
  buildOtpAuthUri,
  encryptSecret,
  decryptSecret,
  checkUserLockout,
  recordFailedAuth,
  resetFailedAuth,
  authRateLimit
} from './auth.js';
import { parseVoiceCommand } from './voiceService.js';
import { evaluateTelemetryRules, recordDeviceAlert } from './ruleEngine.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '../../web');
const DEFAULT_CERT_DIR = path.resolve(__dirname, '../../infra/mosquitto/certs');

const PORT = Number(process.env.PORT || 3000);
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/smart_room_aiot';
const MQTT_URL = process.env.MQTT_URL || 'mqtts://127.0.0.1:8883';
const HMI_DEVICE_ID = 'es3c28p-01';
const SENSOR_DEVICE_ID = 'esp32-sensor-01';
const ROOM_NODES = [HMI_DEVICE_ID, SENSOR_DEVICE_ID];
const DEFAULT_DEVICE_ID = HMI_DEVICE_ID;
const SCHEMA_VERSION = 1;
const CONFIG_TOPIC = 'smartroom/config';
let dbReady = false;

const app = express();
app.use(cors());
app.use(express.json({ limit: '3mb' }));
app.use(express.raw({ type: 'audio/*', limit: '3mb' }));
app.use(express.static(WEB_DIR));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  try {
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const token = reqUrl.searchParams.get('token') || '';
    const user = verifyToken(token);
    if (!user) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    ws.user = user;
  } catch {
    ws.close(4001, 'Unauthorized');
  }
});

function broadcast(event, data) {
  const message = JSON.stringify({ event, data });
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.user) {
      client.send(message);
    }
  }
}

let mqttConnected = false;
let lastBroadcastOnline = false;
let lastCommandActor = { username: 'admin', at: 0 };
const pendingCommands = new Set();
const COMMAND_CONFIRM_TIMEOUT_MS = 3500;

function formatAuditSummary(prev, next) {
  const parts = [];
  if (!prev || prev.light !== next.light) {
    parts.push(next.light ? 'Bật đèn phòng' : 'Tắt đèn phòng');
  }
  if (!prev || prev.fan !== next.fan) {
    parts.push(next.fan ? 'Bật quạt làm mát' : 'Tắt quạt làm mát');
  }
  if (!prev || prev.mode !== next.mode) {
    parts.push(next.mode === 'AUTO' ? 'Chuyển chế độ Tự động' : 'Chuyển chế độ Thủ công');
  }
  return parts.join(' • ');
}

async function recordStateAuditIfChanged(prev, next, rawSource) {
  const summary = formatAuditSummary(prev, next);
  if (!summary) return null;

  const allowedSources = ['web', 'touch', 'voice', 'auto', 'schedule', 'boot', 'sync'];
  const source = allowedSources.includes(rawSource) ? rawSource : 'system';
  if (source === 'boot' || source === 'sync') return null;

  const isRecentWebActor = Date.now() - lastCommandActor.at < 8000;
  let actor = 'ES3C28P';
  if (source === 'web' || source === 'voice') {
    actor = isRecentWebActor ? lastCommandActor.username : 'Người dùng Web';
  } else if (source === 'schedule') {
    actor = 'Lịch hẹn giờ';
  } else if (source === 'touch') {
    actor = 'Màn hình cảm ứng';
  } else if (source === 'auto') {
    actor = 'Tự động hóa';
  }

  const log = await AuditLog.create({
    deviceId: next.deviceId || DEFAULT_DEVICE_ID,
    source,
    actor,
    summary,
    light: Boolean(next.light),
    fan: Boolean(next.fan),
    mode: next.mode === 'MANUAL' ? 'MANUAL' : 'AUTO'
  });
  broadcast('audit', log);
  return log;
}

function resolveMatchingPendingCommands(deviceId, serializedState) {
  if (!serializedState || !serializedState.online) return;
  for (const entry of [...pendingCommands]) {
    if (entry.acceptedDevices && !entry.acceptedDevices.includes(deviceId)) continue;
    const matches = Object.entries(entry.expected).every(
      ([key, val]) => serializedState[key] === val
    );
    if (matches) {
      clearTimeout(entry.timer);
      pendingCommands.delete(entry);
      entry.resolve({ confirmed: true, state: serializedState });
    }
  }
}

async function getAggregatedRoomState() {
  const [hmiDoc, sensorDoc] = await Promise.all([
    DeviceState.findOne({ deviceId: HMI_DEVICE_ID }).lean(),
    DeviceState.findOne({ deviceId: SENSOR_DEVICE_ID }).lean()
  ]);

  const now = Date.now();
  const isFresh = (doc) => Boolean(doc?.lastSeen && now - new Date(doc.lastSeen).getTime() < 15000);
  const hmiOnline = isFresh(hmiDoc);
  const sensorOnline = isFresh(sensorDoc);

  // Chon trang thai dieu khien theo nut cap nhat moi nhat (uu tien sensor node neu cung thoi diem)
  const hmiTime = hmiDoc?.updatedAt ? new Date(hmiDoc.updatedAt).getTime() : 0;
  const sensorTime = sensorDoc?.updatedAt ? new Date(sensorDoc.updatedAt).getTime() : 0;
  const primary =
    sensorDoc && sensorTime >= hmiTime ? sensorDoc : hmiDoc || sensorDoc || { deviceId: DEFAULT_DEVICE_ID };

  const latestTelemetry =
    sensorDoc?.latestTelemetry && typeof sensorDoc.latestTelemetry.temp === 'number'
      ? sensorDoc.latestTelemetry
      : hmiDoc?.latestTelemetry || null;

  return {
    deviceId: primary.deviceId || DEFAULT_DEVICE_ID,
    light: Boolean(primary.light),
    fan: Boolean(primary.fan),
    mode: primary.mode === 'MANUAL' ? 'MANUAL' : 'AUTO',
    online: Boolean(hmiOnline || sensorOnline),
    sensorsConnected: Boolean(sensorDoc?.sensorsConnected || hmiDoc?.sensorsConnected),
    lastSeen:
      sensorOnline && sensorDoc?.lastSeen
        ? sensorDoc.lastSeen
        : hmiDoc?.lastSeen || sensorDoc?.lastSeen || null,
    latestTelemetry,
    nodes: { hmiOnline, sensorOnline }
  };
}

function publishAndAwaitConfirm(deviceId, cmd, expected, timeoutMs = COMMAND_CONFIRM_TIMEOUT_MS, acceptedDevices = ROOM_NODES) {
  return new Promise((resolve) => {
    const published = publishCommand(cmd);
    if (!published) {
      resolve({ confirmed: false, published: false });
      return;
    }

    const entry = {
      deviceId,
      acceptedDevices,
      expected,
      resolve: (result) => resolve({ ...result, published: true }),
      timer: null
    };
    entry.timer = setTimeout(() => {
      pendingCommands.delete(entry);
      resolve({ confirmed: false, published: true, timedOut: true });
    }, timeoutMs);

    pendingCommands.add(entry);
  });
}

async function ensureDefaults() {
  let config = await RoomConfig.findOne({ key: 'default' });
  if (!config) {
    config = await RoomConfig.create({
      key: 'default',
      tempThreshold: 30.0,
      luxThreshold: 120,
      pirTimeoutSec: 15,
      mode: 'AUTO'
    });
  }

  for (const nodeId of ROOM_NODES) {
    const exists = await DeviceState.findOne({ deviceId: nodeId });
    if (!exists) {
      await DeviceState.create({
        deviceId: nodeId,
        light: false,
        fan: false,
        mode: config.mode,
        online: false
      });
    }
  }
  const state = await getAggregatedRoomState();
  return { config, state };
}

function serializeState(stateDoc) {
  if (!stateDoc) return null;
  const obj = stateDoc.toObject ? stateDoc.toObject() : { ...stateDoc };
  const isRecentlySeen = obj.lastSeen && (Date.now() - new Date(obj.lastSeen).getTime() < 15000);
  return {
    ...obj,
    online: Boolean(isRecentlySeen)
  };
}

const mqttConnectOptions = {
  reconnectPeriod: 3000,
  clientId: `smart_room_server_${Math.random().toString(16).slice(2, 8)}`
};

if (MQTT_URL.startsWith('mqtts://')) {
  const caPath = process.env.MQTT_CA_PATH
    ? path.resolve(__dirname, '..', process.env.MQTT_CA_PATH)
    : path.join(DEFAULT_CERT_DIR, 'ca.crt');
  const certPath = process.env.MQTT_CERT_PATH
    ? path.resolve(__dirname, '..', process.env.MQTT_CERT_PATH)
    : path.join(DEFAULT_CERT_DIR, 'smartroom-server.crt');
  const keyPath = process.env.MQTT_KEY_PATH
    ? path.resolve(__dirname, '..', process.env.MQTT_KEY_PATH)
    : path.join(DEFAULT_CERT_DIR, 'smartroom-server.key');

  mqttConnectOptions.ca = fs.readFileSync(caPath);
  mqttConnectOptions.cert = fs.readFileSync(certPath);
  mqttConnectOptions.key = fs.readFileSync(keyPath);
  mqttConnectOptions.rejectUnauthorized = true;
}

const mqttClient = mqtt.connect(MQTT_URL, mqttConnectOptions);

const MQTT_SUB_TOPICS = [
  'smartroom/+/telemetry',
  'smartroom/+/state',
  'smartroom/+/alert',
  'smartroom/+/meta',
  'smartroom/+/voice/start',
  'smartroom/+/voice/chunk',
  'smartroom/+/voice/end',
  // Tuong thich nguoc tam thoi cho thiet bi chua nap lai firmware topic moi
  'room/telemetry',
  'room/state',
  'room/alert'
];

const mqttVoiceSessions = new Map();
const MAX_VOICE_PCM_BYTES = 320000; // ~10s @ 16kHz 16-bit mono

function buildMonoPcm16Wav(pcmBuf, sampleRate = 16000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function handleMqttVoiceTopic(topic, rawPayload) {
  const m = String(topic || '').match(/^smartroom\/([^/]+)\/voice\/(start|chunk|end)$/);
  if (!m) return false;
  const [, deviceId, action] = m;

  if (action === 'start') {
    mqttVoiceSessions.set(deviceId, {
      chunks: [],
      totalBytes: 0,
      sampleRate: 16000,
      startedAt: Date.now()
    });
    try {
      const meta = JSON.parse(rawPayload.toString('utf8'));
      if (Number(meta.sampleRate) >= 8000 && Number(meta.sampleRate) <= 48000) {
        mqttVoiceSessions.get(deviceId).sampleRate = Number(meta.sampleRate);
      }
    } catch {
      // ignore empty/non-json start metadata
    }
    return true;
  }

  if (action === 'chunk') {
    const sess = mqttVoiceSessions.get(deviceId);
    if (!sess) return true;
    const chunkBuf = Buffer.isBuffer(rawPayload) ? rawPayload : Buffer.from(rawPayload);
    if (sess.totalBytes + chunkBuf.length <= MAX_VOICE_PCM_BYTES) {
      sess.chunks.push(chunkBuf);
      sess.totalBytes += chunkBuf.length;
    }
    return true;
  }

  if (action === 'end') {
    const sess = mqttVoiceSessions.get(deviceId);
    mqttVoiceSessions.delete(deviceId);
    if (!sess || sess.totalBytes === 0) {
      mqttClient.publish(
        `smartroom/${deviceId}/voice/reply`,
        JSON.stringify({
          ok: true,
          transcript: '',
          intent: 'UNKNOWN',
          reply_code: 'NO_SPEECH',
          reply_text: 'Khong nhan duoc am thanh.'
        }),
        { qos: 1 }
      );
      return true;
    }

    const pcmBuf = Buffer.concat(sess.chunks);
    const wavBuf = buildMonoPcm16Wav(pcmBuf, sess.sampleRate);
    console.log(`[MQTT Voice] Received ${pcmBuf.length} PCM bytes from ${deviceId}`);

    const result = await executeVoiceCommand({
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      deviceId,
      actorUsername: deviceId
    });

    mqttClient.publish(
      `smartroom/${deviceId}/voice/reply`,
      JSON.stringify({
        ok: true,
        transcript: result.transcript || '',
        intent: result.intent || 'UNKNOWN',
        reply_code: result.reply_code || 'UNKNOWN',
        reply_text: result.reply_text || ''
      }),
      { qos: 1 }
    );
    return true;
  }
  return false;
}

function parseMqttTopic(topic) {
  const parts = String(topic || '').split('/');
  // Chuan Ch2 2.4.3: smartroom/<deviceId>/<channel>
  if (parts.length === 3 && parts[0] === 'smartroom' && parts[1]) {
    return { topicDeviceId: parts[1], channel: parts[2] };
  }
  // Legacy fallback: room/<channel>
  if (parts.length === 2 && parts[0] === 'room') {
    return { topicDeviceId: null, channel: parts[1] };
  }
  return { topicDeviceId: null, channel: null };
}

function publishRetainedConfig(config) {
  if (!mqttConnected || !config) return false;
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    tempThreshold: Number(config.tempThreshold),
    luxThreshold: Number(config.luxThreshold),
    pirTimeoutSec: Number(config.pirTimeoutSec),
    mode: config.mode === 'MANUAL' ? 'MANUAL' : 'AUTO',
    ts: Math.floor(Date.now() / 1000)
  };
  mqttClient.publish(CONFIG_TOPIC, JSON.stringify(payload), { qos: 1, retain: true });
  return true;
}

mqttClient.on('connect', () => {
  mqttConnected = true;
  console.log(`[MQTT] Connected securely to ${MQTT_URL}`);
  mqttClient.subscribe(MQTT_SUB_TOPICS, { qos: 1 }, (err) => {
    if (err) console.error('[MQTT] Subscribe error:', err.message);
  });
  if (dbReady) {
    RoomConfig.findOne({ key: 'default' })
      .then((cfg) => {
        if (cfg) publishRetainedConfig(cfg);
      })
      .catch(() => {});
  }
});

mqttClient.on('close', () => {
  mqttConnected = false;
});

mqttClient.on('error', (err) => {
  console.error('[MQTT] Error:', err.message);
});

mqttClient.on('message', async (topic, rawPayload) => {
  try {
    // Xu ly luong am thanh nhi phan tu nut ES3C28P truoc khi parse JSON
    if (await handleMqttVoiceTopic(topic, rawPayload)) return;

    const { topicDeviceId, channel } = parseMqttTopic(topic);
    if (!channel) return;
    const data = JSON.parse(rawPayload.toString('utf8'));
    const deviceId = topicDeviceId || data.deviceId || DEFAULT_DEVICE_ID;

    if (channel === 'telemetry') {
      if (
        data.temp == null ||
        data.humid == null ||
        data.temp === '' ||
        data.humid === '' ||
        !Number.isFinite(Number(data.temp)) ||
        !Number.isFinite(Number(data.humid))
      ) {
        return;
      }

      const entry = await TelemetryLog.create({
        schemaVersion: Number(data.schemaVersion || SCHEMA_VERSION),
        deviceId,
        temp: Number(data.temp),
        humid: Number(data.humid),
        lux: data.lux != null && data.lux !== '' && Number.isFinite(Number(data.lux)) ? Number(data.lux) : null,
        motion:
          data.motion != null && data.motion !== '' && Number.isFinite(Number(data.motion))
            ? Number(data.motion)
            : null,
        light: Boolean(data.light),
        fan: Boolean(data.fan),
        mode: data.mode === 'MANUAL' ? 'MANUAL' : 'AUTO',
        mock: Boolean(data.mock),
        ts: Number(data.ts || Math.floor(Date.now() / 1000))
      });

      await DeviceState.findOneAndUpdate(
        { deviceId },
        {
          $set: {
            light: entry.light,
            fan: entry.fan,
            mode: entry.mode,
            online: true,
            sensorsConnected: true,
            lastSeen: new Date(),
            latestTelemetry: entry.toObject()
          }
        },
        { upsert: true, new: true }
      );

      const aggregated = await getAggregatedRoomState();
      lastBroadcastOnline = Boolean(aggregated.online);
      broadcast('telemetry', entry);
      broadcast('state', aggregated);

      const config = await RoomConfig.findOne({ key: 'default' });
      await evaluateTelemetryRules({ deviceId, entry, config, broadcast });
    } else if (channel === 'state') {
      const prevState = await DeviceState.findOne({ deviceId }).lean();
      const update =
        data.online === false
          ? { online: false, lastSeen: null }
          : { online: true, lastSeen: new Date() };
      if (typeof data.light === 'boolean') update.light = data.light;
      if (typeof data.fan === 'boolean') update.fan = data.fan;
      if (data.mode === 'AUTO' || data.mode === 'MANUAL') update.mode = data.mode;
      if (typeof data.sensorsConnected === 'boolean') {
        update.sensorsConnected = Boolean(data.sensorsConnected);
      }

      const state = await DeviceState.findOneAndUpdate(
        { deviceId },
        { $set: update },
        { upsert: true, new: true }
      );
      const serialized = serializeState(state);
      const aggregated = await getAggregatedRoomState();
      lastBroadcastOnline = Boolean(aggregated.online);
      broadcast('state', aggregated);
      resolveMatchingPendingCommands(deviceId, aggregated);

      // Dong bo cam ung tu Nut 1 (ES3C28P) sang Nut 2 (esp32-sensor-01) de dong/ngat Relay tuc thi
      if (deviceId === HMI_DEVICE_ID && data.online !== false && data.source === 'touch') {
        const fwdCmd = { source: 'touch' };
        if (typeof data.light === 'boolean') fwdCmd.light = data.light;
        if (typeof data.fan === 'boolean') fwdCmd.fan = data.fan;
        if (data.mode === 'AUTO' || data.mode === 'MANUAL') fwdCmd.mode = data.mode;
        publishCommand(fwdCmd, SENSOR_DEVICE_ID);
      }

      if (data.online !== false && data.source !== 'heartbeat') {
        await recordStateAuditIfChanged(prevState, serialized, data.source);
      }
    } else if (channel === 'meta') {
      await DeviceState.findOneAndUpdate(
        { deviceId },
        { $set: { meta: { ...data, updatedAt: new Date().toISOString() } } },
        { upsert: true }
      );
    } else if (channel === 'alert') {
      await recordDeviceAlert({
        deviceId,
        type: data.type || 'DEVICE_ALERT',
        severity: data.severity || 'warning',
        message: data.message || 'Cảnh báo từ thiết bị IoT',
        value: data.value ?? null,
        broadcast
      });
    }
  } catch (err) {
    console.error(`[MQTT] Failed to process ${topic}:`, err.message);
  }
});

function publishCommand(payload, targetDeviceId = null) {
  if (!mqttConnected) return false;
  const envelope = {
    schemaVersion: SCHEMA_VERSION,
    cmdId: crypto.randomUUID(),
    ts: Math.floor(Date.now() / 1000),
    ...payload
  };
  const targets = targetDeviceId ? [targetDeviceId] : ROOM_NODES;
  const raw = JSON.stringify(envelope);
  for (const devId of targets) {
    mqttClient.publish(`smartroom/${devId}/cmd`, raw, { qos: 1 });
  }
  return true;
}

// ============================================================================
// Authentication Endpoints (JWT HS256 iss/aud/refresh + RBAC + TOTP 2FA)
// ============================================================================

function serializeUser(user) {
  return {
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    totpEnabled: Boolean(user.totpEnabled),
    mustChangePassword: Boolean(user.mustChangePassword)
  };
}

function issueSessionTokens(user) {
  return {
    token: signToken(user, { type: 'access' }),
    refreshToken: signToken(user, { type: 'refresh' }),
    user: serializeUser(user)
  };
}

app.post('/api/auth/login', authRateLimit, async (req, res) => {
  const { username, password, totpCode } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ ok: false, message: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' });
  }

  const user = await AuthUser.findOne({ username: String(username).trim() });
  if (user) {
    const lock = checkUserLockout(user);
    if (lock.locked) {
      return res.status(429).json({
        ok: false,
        error: 'ACCOUNT_LOCKED',
        message: `Tài khoản tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau ${lock.retryAfterSec} giây.`
      });
    }
  }

  if (!user || !verifyPassword(String(password), user.passwordHash)) {
    if (user) await recordFailedAuth(user);
    return res.status(401).json({ ok: false, message: 'Sai tài khoản hoặc mật khẩu.' });
  }

  if (user.totpEnabled && user.totpSecretEnc) {
    if (totpCode) {
      const secret = decryptSecret(user.totpSecretEnc);
      const result = verifyTotpCode(secret, totpCode, user.totpLastUsedStep);
      if (!result.valid) {
        await recordFailedAuth(user);
        const msg =
          result.reason === 'REPLAY_DETECTED'
            ? 'Mã 2FA này đã được sử dụng. Vui lòng chờ chu kỳ 30 giây tiếp theo.'
            : 'Mã xác thực 2FA không chính xác.';
        return res.status(401).json({ ok: false, error: result.reason, message: msg });
      }
      user.totpLastUsedStep = result.step;
      await resetFailedAuth(user);
      return res.json({ ok: true, ...issueSessionTokens(user) });
    }

    const tempToken = signToken(user, { type: 'preauth' });
    return res.json({
      ok: true,
      requires2fa: true,
      tempToken,
      message: 'Vui lòng nhập mã xác thực 6 chữ số từ ứng dụng Authenticator.'
    });
  }

  await resetFailedAuth(user);
  res.json({ ok: true, ...issueSessionTokens(user) });
});

app.post('/api/auth/2fa/verify', authRateLimit, async (req, res) => {
  const { tempToken, code } = req.body || {};
  const payload = verifyToken(tempToken, 'preauth');
  if (!payload) {
    return res.status(401).json({
      ok: false,
      error: 'INVALID_PREAUTH',
      message: 'Phiên xác thực 2FA đã hết hạn, vui lòng đăng nhập lại.'
    });
  }

  const user = await AuthUser.findOne({ username: payload.username });
  if (!user || !user.totpEnabled || !user.totpSecretEnc) {
    return res.status(401).json({ ok: false, message: 'Tài khoản chưa bật 2FA.' });
  }

  const lock = checkUserLockout(user);
  if (lock.locked) {
    return res.status(429).json({
      ok: false,
      error: 'ACCOUNT_LOCKED',
      message: `Tài khoản tạm khóa. Vui lòng thử lại sau ${lock.retryAfterSec} giây.`
    });
  }

  const secret = decryptSecret(user.totpSecretEnc);
  const result = verifyTotpCode(secret, code, user.totpLastUsedStep);
  if (!result.valid) {
    await recordFailedAuth(user);
    const msg =
      result.reason === 'REPLAY_DETECTED'
        ? 'Mã 2FA này đã được sử dụng. Vui lòng chờ mã mới (30 giây).'
        : 'Mã xác thực 2FA không chính xác.';
    return res.status(401).json({ ok: false, error: result.reason, message: msg });
  }

  user.totpLastUsedStep = result.step;
  await resetFailedAuth(user);
  return res.json({ ok: true, ...issueSessionTokens(user) });
});

app.post('/api/auth/refresh', async (req, res) => {
  const { refreshToken } = req.body || {};
  const payload = verifyToken(refreshToken, 'refresh');
  if (!payload) {
    return res.status(401).json({
      ok: false,
      error: 'INVALID_REFRESH',
      message: 'Phiên làm mới đã hết hạn, vui lòng đăng nhập lại.'
    });
  }
  const user = await AuthUser.findOne({ username: payload.username });
  if (!user) {
    return res.status(401).json({ ok: false, error: 'USER_NOT_FOUND' });
  }
  return res.json({ ok: true, ...issueSessionTokens(user) });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }
  res.json({ ok: true, user: serializeUser(user) });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 8) {
    return res.status(400).json({ ok: false, message: 'Mật khẩu mới cần tối thiểu 8 ký tự.' });
  }
  if (String(newPassword) === 'smartroom2026') {
    return res.status(400).json({ ok: false, message: 'Không được sử dụng lại mật khẩu mặc định.' });
  }
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user || !verifyPassword(String(currentPassword), user.passwordHash)) {
    return res.status(401).json({ ok: false, message: 'Mật khẩu hiện tại không đúng.' });
  }
  user.passwordHash = hashPassword(String(newPassword));
  user.mustChangePassword = false;
  await user.save();
  res.json({
    ok: true,
    message: 'Đã cập nhật mật khẩu thành công.',
    user: serializeUser(user)
  });
});

app.post('/api/auth/2fa/setup', requireAuth, async (req, res) => {
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user) return res.status(404).json({ ok: false, message: 'Không tìm thấy tài khoản.' });
  const secret = generateTotpSecret();
  user.totpPendingSecretEnc = encryptSecret(secret);
  await user.save();
  const otpauthUri = buildOtpAuthUri({
    username: user.username,
    secret,
    issuer: 'SmartRoom-IT4735'
  });
  res.json({ ok: true, secret, otpauthUri });
});

app.post('/api/auth/2fa/enable', requireAuth, async (req, res) => {
  const { code } = req.body || {};
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user || !user.totpPendingSecretEnc) {
    return res.status(400).json({ ok: false, message: 'Chưa khởi tạo khóa 2FA. Hãy nhấn Thiết lập trước.' });
  }
  const secret = decryptSecret(user.totpPendingSecretEnc);
  const result = verifyTotpCode(secret, code, -1);
  if (!result.valid) {
    return res.status(400).json({ ok: false, message: 'Mã xác thực 6 chữ số không đúng.' });
  }
  user.totpSecretEnc = user.totpPendingSecretEnc;
  user.totpPendingSecretEnc = '';
  user.totpEnabled = true;
  user.totpLastUsedStep = result.step;
  await user.save();
  res.json({
    ok: true,
    message: 'Đã kích hoạt xác thực 2 lớp (TOTP 2FA).',
    user: serializeUser(user)
  });
});

app.post('/api/auth/2fa/disable', requireAuth, async (req, res) => {
  const { password, code } = req.body || {};
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user || !user.totpEnabled) {
    return res.status(400).json({ ok: false, message: 'Tài khoản hiện chưa bật 2FA.' });
  }
  if (!password || !verifyPassword(String(password), user.passwordHash)) {
    return res.status(401).json({ ok: false, message: 'Mật khẩu xác nhận không đúng.' });
  }
  const secret = decryptSecret(user.totpSecretEnc);
  const result = verifyTotpCode(secret, code, user.totpLastUsedStep);
  if (!result.valid) {
    return res.status(401).json({ ok: false, message: 'Mã 2FA xác nhận không hợp lệ.' });
  }
  user.totpEnabled = false;
  user.totpSecretEnc = '';
  user.totpPendingSecretEnc = '';
  user.totpLastUsedStep = -1;
  await user.save();
  res.json({
    ok: true,
    message: 'Đã tắt xác thực 2 lớp (TOTP 2FA).',
    user: serializeUser(user)
  });
});

// ============================================================================
// REST API Endpoints (theo docs/CONTRACT.md)
// ============================================================================

app.get('/api/health', (req, res) => {
  res.json({
    ok: mongoose.connection.readyState === 1 && mqttConnected,
    mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    mqtt: mqttConnected ? 'connected' : 'disconnected',
    uptimeSec: Math.round(process.uptime())
  });
});

app.get('/api/state', requireAuth, async (req, res) => {
  const { config, state } = await ensureDefaults();
  res.json({
    state,
    config
  });
});

// Da chuyen dong bo cau hinh ESP32 sang MQTTS retained topic smartroom/config -> khoa xac thuc HTTP
app.get('/api/config', requireAuth, async (req, res) => {
  const { config } = await ensureDefaults();
  res.json(config);
});

app.put('/api/config', requireAuth, requireRole('admin'), async (req, res) => {
  const { tempThreshold, luxThreshold, pirTimeoutSec, mode } = req.body || {};
  const patch = {};
  if (Number.isFinite(Number(tempThreshold))) patch.tempThreshold = Number(tempThreshold);
  if (Number.isFinite(Number(luxThreshold))) patch.luxThreshold = Number(luxThreshold);
  if (Number.isFinite(Number(pirTimeoutSec))) patch.pirTimeoutSec = Number(pirTimeoutSec);
  if (mode === 'AUTO' || mode === 'MANUAL') patch.mode = mode;

  const config = await RoomConfig.findOneAndUpdate(
    { key: 'default' },
    { $set: patch },
    { upsert: true, new: true }
  );

  // Luon cap nhat ban tin retained tren MQTTS 8883 (ke ca khi mach tam offline)
  publishRetainedConfig(config);

  const { state: currentState } = await ensureDefaults();
  const isOnline = Boolean(serializeState(currentState)?.online);

  if (isOnline) {
    publishCommand({
      tempThreshold: config.tempThreshold,
      luxThreshold: config.luxThreshold,
      pirTimeoutSec: config.pirTimeoutSec,
      mode: config.mode,
      source: 'web'
    });
  }

  broadcast('config', config);
  res.json({ ...config.toObject(), deviceSynced: isOnline });
});

app.post('/api/command', requireAuth, requireRole('admin'), async (req, res) => {
  const { light, fan, mode, source } = req.body || {};
  const cmd = { source: source || 'web' };
  const expected = {};

  if (typeof light === 'boolean') {
    cmd.light = light;
    expected.light = light;
  }
  if (typeof fan === 'boolean') {
    cmd.fan = fan;
    expected.fan = fan;
  }
  if (mode === 'AUTO' || mode === 'MANUAL') {
    cmd.mode = mode;
    expected.mode = mode;
  }

  if (Object.keys(expected).length === 0) {
    return res.status(400).json({ ok: false, error: 'EMPTY_COMMAND', message: 'Lệnh điều khiển trống.' });
  }

  const { state: currentState } = await ensureDefaults();
  const serializedCurrent = serializeState(currentState);
  if (!serializedCurrent?.online) {
    return res.status(503).json({
      ok: false,
      confirmed: false,
      error: 'DEVICE_OFFLINE',
      message: 'Thiết bị ES3C28P đang ngoại tuyến, tạm khóa điều khiển để tránh lệch trạng thái.',
      state: serializedCurrent
    });
  }

  lastCommandActor = { username: req.user?.username || 'admin', at: Date.now() };
  const confirm = await publishAndAwaitConfirm(DEFAULT_DEVICE_ID, cmd, expected);
  if (!confirm.published) {
    return res.status(503).json({
      ok: false,
      confirmed: false,
      error: 'MQTT_DISCONNECTED',
      message: 'Máy chủ mất kết nối tới MQTT Broker.',
      state: serializedCurrent
    });
  }

  if (!confirm.confirmed) {
    const latestDoc = await DeviceState.findOne({ deviceId: DEFAULT_DEVICE_ID });
    return res.status(504).json({
      ok: false,
      confirmed: false,
      error: 'COMMAND_TIMEOUT',
      message: 'Đã gửi lệnh nhưng thiết bị ES3C28P chưa phản hồi xác nhận.',
      state: serializeState(latestDoc)
    });
  }

  if (expected.mode) {
    await RoomConfig.findOneAndUpdate({ key: 'default' }, { $set: { mode: expected.mode } }, { upsert: true });
  }

  return res.json({
    ok: true,
    published: true,
    confirmed: true,
    command: cmd,
    state: confirm.state
  });
});

// Slide 3.3.4: Time-Series API (range/from/to, keyset before, server-side downsampling bucket)
app.get('/api/telemetry', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 60), 1), 300);
  const range = String(req.query.range || 'all');
  const bucketParam = String(req.query.bucket || 'auto');
  const query = {};

  const RANGE_MS = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000
  };

  if (RANGE_MS[range]) {
    query.createdAt = { $gte: new Date(Date.now() - RANGE_MS[range]) };
  } else if (req.query.from || req.query.to) {
    query.createdAt = {};
    if (req.query.from) query.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) query.createdAt.$lte = new Date(req.query.to);
  }
  if (req.query.before) {
    query.createdAt = { ...(query.createdAt || {}), $lt: new Date(req.query.before) };
  }

  const BUCKET_MS = { '1m': 60 * 1000, '5m': 5 * 60 * 1000, '1h': 60 * 60 * 1000 };
  let effectiveBucket = BUCKET_MS[bucketParam] || 0;
  if (bucketParam === 'auto' && range === '24h') {
    effectiveBucket = BUCKET_MS['5m'];
  }

  if (effectiveBucket > 0) {
    const agg = await TelemetryLog.aggregate([
      { $match: query },
      {
        $group: {
          _id: {
            $toDate: {
              $subtract: [
                { $toLong: '$createdAt' },
                { $mod: [{ $toLong: '$createdAt' }, effectiveBucket] }
              ]
            }
          },
          temp: { $avg: '$temp' },
          humid: { $avg: '$humid' },
          lux: { $avg: '$lux' },
          motion: { $max: '$motion' },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: -1 } },
      { $limit: limit }
    ]);
    const rows = agg.reverse().map((b) => ({
      createdAt: b._id,
      temp: Number(b.temp.toFixed(1)),
      humid: Number(b.humid.toFixed(1)),
      lux: b.lux == null ? null : Math.round(b.lux),
      motion: b.motion == null ? null : b.motion,
      samples: b.count
    }));
    return res.json(rows);
  }

  const rows = await TelemetryLog.find(query).sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows.reverse());
});

// Slide 3.3.4 Nguyen tac #3: Idempotent batch upsert theo (deviceId, ts) chong trung lap
app.post('/api/telemetry/batch', async (req, res) => {
  const { deviceId = DEFAULT_DEVICE_ID, items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }

  const ops = items
    .filter((item) => item && Number.isFinite(Number(item.temp)) && Number.isFinite(Number(item.humid)))
    .map((item) => {
      const devId = item.deviceId || deviceId;
      const ts = Number(item.ts || Math.floor(Date.now() / 1000));
      return {
        updateOne: {
          filter: { deviceId: devId, ts },
          update: {
            $setOnInsert: {
              deviceId: devId,
              temp: Number(item.temp),
              humid: Number(item.humid),
              lux: Number(item.lux ?? 0),
              motion: Number(item.motion ?? 0),
              light: Boolean(item.light),
              fan: Boolean(item.fan),
              mode: item.mode === 'MANUAL' ? 'MANUAL' : 'AUTO',
              mock: Boolean(item.mock),
              ts
            }
          },
          upsert: true
        }
      };
    });

  if (ops.length === 0) {
    return res.status(400).json({ error: 'No valid telemetry items' });
  }

  const result = await TelemetryLog.bulkWrite(ops, { ordered: false });
  res.json({ inserted: result.upsertedCount, totalReceived: ops.length, idempotent: true });
});

app.get('/api/alerts', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
  const rows = await Alert.find().sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows);
});

app.post('/api/alerts/:id/ack', requireAuth, requireRole('admin'), async (req, res) => {
  const alert = await Alert.findByIdAndUpdate(
    req.params.id,
    { $set: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() } },
    { new: true }
  );
  if (!alert) return res.status(404).json({ ok: false, message: 'Không tìm thấy cảnh báo.' });
  broadcast('alert_update', alert);
  res.json({ ok: true, alert });
});

app.post('/api/alerts/:id/clear', requireAuth, requireRole('admin'), async (req, res) => {
  const alert = await Alert.findByIdAndUpdate(
    req.params.id,
    { $set: { status: 'CLEARED', clearedAt: new Date() } },
    { new: true }
  );
  if (!alert) return res.status(404).json({ ok: false, message: 'Không tìm thấy cảnh báo.' });
  broadcast('alert_update', alert);
  res.json({ ok: true, alert });
});

app.get('/api/audit-logs', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 100);
  const rows = await AuditLog.find().sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows);
});

app.get('/api/schedules', requireAuth, async (req, res) => {
  const rows = await Schedule.find({ enabled: true }).sort({ createdAt: -1 }).lean();
  res.json(rows);
});

app.post('/api/schedules', requireAuth, requireRole('admin'), async (req, res) => {
  const { kind, target, action, minutes, timeOfDay } = req.body || {};
  if (!['countdown', 'daily'].includes(kind)) {
    return res.status(400).json({ ok: false, message: 'Loại lịch phải là countdown hoặc daily.' });
  }
  if (!['light', 'fan', 'all'].includes(target)) {
    return res.status(400).json({ ok: false, message: 'Thiết bị mục tiêu không hợp lệ.' });
  }
  if (!['ON', 'OFF'].includes(action)) {
    return res.status(400).json({ ok: false, message: 'Hành động phải là ON hoặc OFF.' });
  }

  const targetNames = { light: 'đèn phòng', fan: 'quạt làm mát', all: 'đèn & quạt' };
  const actionLabel = action === 'ON' ? 'Bật' : 'Tắt';
  let runAt = null;
  let cleanTime = '';
  let title = '';

  if (kind === 'countdown') {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
      return res.status(400).json({ ok: false, message: 'Số phút hẹn giờ cần từ 1 đến 1440.' });
    }
    runAt = new Date(Date.now() + Math.round(mins * 60 * 1000));
    const hhmm = runAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
    title = `${actionLabel} ${targetNames[target]} lúc ${hhmm} (sau ${Math.round(mins)} phút)`;
  } else {
    if (!/^\d{2}:\d{2}$/.test(String(timeOfDay || ''))) {
      return res.status(400).json({ ok: false, message: 'Giờ hẹn hằng ngày cần dạng HH:mm (ví dụ 17:30).' });
    }
    cleanTime = String(timeOfDay);
    title = `${actionLabel} ${targetNames[target]} hằng ngày lúc ${cleanTime}`;
  }

  const schedule = await Schedule.create({
    deviceId: DEFAULT_DEVICE_ID,
    title,
    kind,
    target,
    action,
    runAt,
    timeOfDay: cleanTime,
    enabled: true,
    createdBy: req.user?.username || 'admin'
  });

  broadcast('schedules_changed', { id: schedule._id });
  res.status(201).json({ ok: true, schedule });
});

app.delete('/api/schedules/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const deleted = await Schedule.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ ok: false, message: 'Không tìm thấy lịch hẹn.' });
  broadcast('schedules_changed', { id: deleted._id });
  res.json({ ok: true });
});

async function executeVoiceCommand({
  text = '',
  audioBase64 = '',
  mimeType = 'audio/wav',
  deviceId = 'web-client',
  actorUsername = 'admin'
}) {
  const { config: currentConfig, state: currentStateDoc } = await ensureDefaults();
  const serializedCurrent = serializeState(currentStateDoc);
  const activeSchedules = await Schedule.find({ enabled: true }).sort({ createdAt: -1 }).lean();

  const result = await parseVoiceCommand({
    text,
    audioBase64,
    mimeType,
    context: {
      state: serializedCurrent,
      config: currentConfig,
      schedules: activeSchedules
    }
  });

  // 1. Hủy toàn bộ lịch hẹn giờ qua giọng nói
  if (result.clearSchedules) {
    const del = await Schedule.deleteMany({ enabled: true });
    broadcast('schedules_changed', { cleared: true });
    if (del.deletedCount === 0) {
      result.reply_text = 'Hiện không có lịch hẹn giờ nào để hủy.';
    } else {
      result.reply_text = `Đã hủy ${del.deletedCount} lịch hẹn giờ đang hoạt động.`;
    }
  }

  // 2. Tạo lịch hẹn giờ qua giọng nói (1 câu thay 6 thao tác bấm)
  if (result.schedule) {
    const sched = result.schedule;
    const targetNames = { light: 'đèn phòng', fan: 'quạt làm mát', all: 'đèn và quạt' };
    const actionLabel = sched.action === 'ON' ? 'Bật' : 'Tắt';
    let runAt = null;
    let cleanTime = '';
    let title = '';

    if (sched.kind === 'countdown') {
      runAt = new Date(Date.now() + Math.round(sched.minutes * 60 * 1000));
      const hhmm = runAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
      title = `${actionLabel} ${targetNames[sched.target]} lúc ${hhmm} (sau ${Math.round(sched.minutes)} phút)`;
      result.reply_text = `Đã hẹn giờ ${actionLabel.toLowerCase()} ${targetNames[sched.target]} sau ${Math.round(sched.minutes)} phút (lúc ${hhmm}).`;
    } else {
      cleanTime = sched.timeOfDay;
      title = `${actionLabel} ${targetNames[sched.target]} hằng ngày lúc ${cleanTime}`;
      result.reply_text = `Đã đặt lịch hằng ngày ${actionLabel.toLowerCase()} ${targetNames[sched.target]} lúc ${cleanTime}.`;
    }

    const createdSched = await Schedule.create({
      deviceId: DEFAULT_DEVICE_ID,
      title,
      kind: sched.kind,
      target: sched.target,
      action: sched.action,
      runAt,
      timeOfDay: cleanTime,
      enabled: true,
      createdBy: actorUsername
    });
    broadcast('schedules_changed', { id: createdSched._id });
  }

  // 3. Đổi ngưỡng tự động hóa qua giọng nói
  if (result.configPatch && Object.keys(result.configPatch).length > 0) {
    const updatedCfg = await RoomConfig.findOneAndUpdate(
      { key: 'default' },
      { $set: result.configPatch },
      { upsert: true, new: true }
    );
    publishRetainedConfig(updatedCfg);
    if (serializedCurrent?.online) {
      publishCommand({
        tempThreshold: updatedCfg.tempThreshold,
        luxThreshold: updatedCfg.luxThreshold,
        pirTimeoutSec: updatedCfg.pirTimeoutSec,
        mode: updatedCfg.mode,
        source: 'voice'
      });
    }
    broadcast('config', updatedCfg);
  }

  // 4. Thực thi lệnh điều khiển / kịch bản ngữ cảnh (có xác nhận thật từ mạch)
  const cmd = { source: 'voice' };
  const expected = {};

  if (typeof result.actions?.light === 'boolean') {
    cmd.light = result.actions.light;
    expected.light = result.actions.light;
  }
  if (typeof result.actions?.fan === 'boolean') {
    cmd.fan = result.actions.fan;
    expected.fan = result.actions.fan;
  }
  if (result.actions?.mode === 'AUTO' || result.actions?.mode === 'MANUAL') {
    cmd.mode = result.actions.mode;
    expected.mode = result.actions.mode;
  }

  if (Object.keys(expected).length > 0) {
    if (!serializedCurrent?.online) {
      result.reply_code = 'DEVICE_OFFLINE';
      result.reply_text = 'Hệ thống mạch điều khiển đang ngoại tuyến, không thể thực hiện lệnh ngay lúc này.';
    } else {
      lastCommandActor = { username: actorUsername, at: Date.now() };
      const confirm = await publishAndAwaitConfirm(DEFAULT_DEVICE_ID, cmd, expected);
      if (confirm.confirmed && expected.mode) {
        await RoomConfig.findOneAndUpdate(
          { key: 'default' },
          { $set: { mode: expected.mode } },
          { upsert: true }
        );
      } else if (!confirm.confirmed) {
        result.reply_code = 'COMMAND_TIMEOUT';
        result.reply_text = `${result.reply_text} (Thiết bị chưa phản hồi xác nhận.)`;
      }
    }
  }

  const logEntry = await VoiceLog.create({
    deviceId,
    transcript: result.transcript,
    actions: result.actions,
    replyCode: result.reply_code,
    replyText: result.reply_text,
    provider: result.provider
  });
  broadcast('voice', logEntry);

  return result;
}

app.post('/api/voice-command', requireAuth, requireRole('admin'), async (req, res) => {
  let text = '';
  let audioBase64 = '';
  let mimeType = 'audio/wav';
  let deviceId = 'web-client';

  if (Buffer.isBuffer(req.body)) {
    audioBase64 = req.body.toString('base64');
    mimeType = req.headers['content-type'] || 'audio/wav';
    deviceId = String(req.headers['x-device-id'] || DEFAULT_DEVICE_ID);
  } else if (req.body && typeof req.body === 'object') {
    text = req.body.text || '';
    audioBase64 = req.body.audioBase64 || '';
    mimeType = req.body.mimeType || 'audio/wav';
    deviceId = req.body.deviceId || 'web-client';
  }

  const result = await executeVoiceCommand({
    text,
    audioBase64,
    mimeType,
    deviceId,
    actorUsername: req.user?.username || 'admin'
  });
  res.json(result);
});

app.get('/api/voice-logs', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
  const rows = await VoiceLog.find().sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows);
});

// ============================================================================
// Quyen rieng tu & Xoa du lieu ca nhan (Luat BVDLCN 2025 & ETSI 5.8 / 5.11)
// ============================================================================

app.delete('/api/privacy/voice-logs', requireAuth, requireRole('admin'), async (req, res) => {
  const result = await VoiceLog.deleteMany({});
  broadcast('voice_cleared', { deletedCount: result.deletedCount });
  res.json({
    ok: true,
    deletedCount: result.deletedCount,
    message: `Đã xóa ${result.deletedCount} bản ghi lịch sử giọng nói.`
  });
});

app.delete('/api/privacy/my-data', requireAuth, requireRole('admin'), async (req, res) => {
  const scopes = Array.isArray(req.body?.scopes)
    ? req.body.scopes
    : ['voice', 'telemetry', 'audit'];
  const deleted = { voiceLogs: 0, telemetryLogs: 0, auditLogs: 0 };

  if (scopes.includes('voice')) {
    deleted.voiceLogs = (await VoiceLog.deleteMany({})).deletedCount;
    broadcast('voice_cleared', { deletedCount: deleted.voiceLogs });
  }
  if (scopes.includes('telemetry')) {
    deleted.telemetryLogs = (await TelemetryLog.deleteMany({})).deletedCount;
    await DeviceState.updateMany({}, { $set: { latestTelemetry: null } });
  }
  if (scopes.includes('audit')) {
    deleted.auditLogs = (await AuditLog.deleteMany({})).deletedCount;
  }
  broadcast('data_cleared', { scopes, deleted });
  res.json({
    ok: true,
    deleted,
    message: 'Đã xóa dữ liệu cá nhân theo yêu cầu.'
  });
});

async function processDueSchedules() {
  const now = new Date();
  const activeSchedules = await Schedule.find({ enabled: true });
  if (activeSchedules.length === 0) return;

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const nowTime = `${hh}:${mm}`;
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${nowTime}`;

  for (const sched of activeSchedules) {
    let shouldRun = false;
    if (sched.kind === 'countdown' && sched.runAt && now >= new Date(sched.runAt)) {
      shouldRun = true;
    } else if (sched.kind === 'daily' && sched.timeOfDay === nowTime && sched.lastRunKey !== todayKey) {
      shouldRun = true;
    }

    if (!shouldRun) continue;

    const val = sched.action === 'ON';
    const cmd = { source: 'schedule', mode: 'MANUAL' };
    if (sched.target === 'light' || sched.target === 'all') cmd.light = val;
    if (sched.target === 'fan' || sched.target === 'all') cmd.fan = val;

    publishCommand(cmd);
    console.log(`[Schedule] Thực thi lịch: ${sched.title}`);

    if (sched.kind === 'countdown') {
      sched.enabled = false;
      sched.lastRunKey = todayKey;
      await sched.save();
    } else {
      sched.lastRunKey = todayKey;
      await sched.save();
    }
    broadcast('schedules_changed', { id: sched._id, fired: true });
  }
}

async function start() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log(`[MongoDB] Connected to ${MONGO_URI}`);
    await initAuthSystem();
    const { config, state: initialState } = await ensureDefaults();
    dbReady = true;
    publishRetainedConfig(config);
    lastBroadcastOnline = Boolean(serializeState(initialState)?.online);

    setInterval(async () => {
      try {
        await processDueSchedules();
      } catch (err) {
        console.error('[Scheduler]', err.message);
      }
    }, 5000);

    setInterval(async () => {
      try {
        const docs = await DeviceState.find({ deviceId: { $in: ROOM_NODES } });
        const now = Date.now();
        let anyStaleReset = false;
        for (const doc of docs) {
          const fresh = doc.lastSeen && now - new Date(doc.lastSeen).getTime() < 15000;
          if (!fresh && doc.online) {
            await DeviceState.updateOne({ _id: doc._id }, { $set: { online: false } });
            anyStaleReset = true;
          }
        }
        const aggregated = await getAggregatedRoomState();
        if (anyStaleReset || (!aggregated.online && lastBroadcastOnline)) {
          lastBroadcastOnline = Boolean(aggregated.online);
          broadcast('state', aggregated);
        } else {
          lastBroadcastOnline = Boolean(aggregated.online);
        }
      } catch (err) {
        console.error('[Heartbeat Check]', err.message);
      }
    }, 10000);

    const LISTEN_HOST = process.env.HOST || '127.0.0.1';
    server.listen(PORT, LISTEN_HOST, () => {
      console.log(`[HTTP/WS] Smart Room Server running at http://${LISTEN_HOST}:${PORT}`);
    });
  } catch (err) {
    console.error('[Startup Error]', err.message);
    process.exit(1);
  }
}

start();
