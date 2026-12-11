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
  requireAuth
} from './auth.js';
import { parseVoiceCommand } from './voiceService.js';
import { evaluateTelemetryRules, recordDeviceAlert } from './ruleEngine.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '../../web');

const PORT = Number(process.env.PORT || 3000);
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/smart_room_aiot';
const MQTT_URL = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
const DEFAULT_DEVICE_ID = 'es3c28p-01';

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
    if (entry.deviceId !== deviceId) continue;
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

function publishAndAwaitConfirm(deviceId, cmd, expected, timeoutMs = COMMAND_CONFIRM_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const published = publishCommand(cmd);
    if (!published) {
      resolve({ confirmed: false, published: false });
      return;
    }

    const entry = {
      deviceId,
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

  let state = await DeviceState.findOne({ deviceId: DEFAULT_DEVICE_ID });
  if (!state) {
    state = await DeviceState.create({
      deviceId: DEFAULT_DEVICE_ID,
      light: false,
      fan: false,
      mode: config.mode,
      online: false
    });
  }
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

const mqttClient = mqtt.connect(MQTT_URL, {
  reconnectPeriod: 3000,
  clientId: `smart_room_server_${Math.random().toString(16).slice(2, 8)}`
});

mqttClient.on('connect', () => {
  mqttConnected = true;
  console.log(`[MQTT] Connected to ${MQTT_URL}`);
  mqttClient.subscribe(['room/telemetry', 'room/state', 'room/alert'], (err) => {
    if (err) console.error('[MQTT] Subscribe error:', err.message);
  });
});

mqttClient.on('close', () => {
  mqttConnected = false;
});

mqttClient.on('error', (err) => {
  console.error('[MQTT] Error:', err.message);
});

mqttClient.on('message', async (topic, rawPayload) => {
  try {
    const data = JSON.parse(rawPayload.toString('utf8'));
    const deviceId = data.deviceId || DEFAULT_DEVICE_ID;

    if (topic === 'room/telemetry') {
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
        deviceId,
        temp: Number(data.temp),
        humid: Number(data.humid),
        lux: Number(data.lux ?? 0),
        motion: Number(data.motion ?? 0),
        light: Boolean(data.light),
        fan: Boolean(data.fan),
        mode: data.mode === 'MANUAL' ? 'MANUAL' : 'AUTO',
        mock: Boolean(data.mock),
        ts: Number(data.ts || Math.floor(Date.now() / 1000))
      });

      const state = await DeviceState.findOneAndUpdate(
        { deviceId },
        {
          $set: {
            light: entry.light,
            fan: entry.fan,
            mode: entry.mode,
            online: true,
            lastSeen: new Date(),
            latestTelemetry: entry.toObject()
          }
        },
        { upsert: true, new: true }
      );

      lastBroadcastOnline = true;
      broadcast('telemetry', entry);
      broadcast('state', serializeState(state));

      const config = await RoomConfig.findOne({ key: 'default' });
      await evaluateTelemetryRules({ deviceId, entry, config, broadcast });
    } else if (topic === 'room/state') {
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
      lastBroadcastOnline = Boolean(serialized?.online);
      broadcast('state', serialized);
      resolveMatchingPendingCommands(deviceId, serialized);

      if (data.online !== false && data.source !== 'heartbeat') {
        await recordStateAuditIfChanged(prevState, serialized, data.source);
      }
    } else if (topic === 'room/alert') {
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

function publishCommand(payload) {
  if (!mqttConnected) return false;
  mqttClient.publish('room/command', JSON.stringify(payload));
  return true;
}

// ============================================================================
// Authentication Endpoints (JWT HS256 + scrypt password hashing)
// ============================================================================

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ ok: false, message: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' });
  }

  const user = await AuthUser.findOne({ username: String(username).trim() });
  if (!user || !verifyPassword(String(password), user.passwordHash)) {
    return res.status(401).json({ ok: false, message: 'Sai tài khoản hoặc mật khẩu.' });
  }

  const token = signToken(user);
  res.json({
    ok: true,
    token,
    user: {
      username: user.username,
      displayName: user.displayName,
      role: user.role
    }
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ ok: true, user: req.user });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ ok: false, message: 'Mật khẩu mới cần tối thiểu 6 ký tự.' });
  }
  const user = await AuthUser.findOne({ username: req.user.username });
  if (!user || !verifyPassword(String(currentPassword), user.passwordHash)) {
    return res.status(401).json({ ok: false, message: 'Mật khẩu hiện tại không đúng.' });
  }
  user.passwordHash = hashPassword(String(newPassword));
  await user.save();
  res.json({ ok: true, message: 'Đã cập nhật mật khẩu thành công.' });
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
    state: serializeState(state),
    config
  });
});

// De mo cho ESP32 lay cau hinh nguong luc khoi dong (chi doc nguong)
app.get('/api/config', async (req, res) => {
  const { config } = await ensureDefaults();
  res.json(config);
});

app.put('/api/config', requireAuth, async (req, res) => {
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

app.post('/api/command', requireAuth, async (req, res) => {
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
      lux: Math.round(b.lux),
      motion: b.motion,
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

app.post('/api/alerts/:id/ack', requireAuth, async (req, res) => {
  const alert = await Alert.findByIdAndUpdate(
    req.params.id,
    { $set: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() } },
    { new: true }
  );
  if (!alert) return res.status(404).json({ ok: false, message: 'Không tìm thấy cảnh báo.' });
  broadcast('alert_update', alert);
  res.json({ ok: true, alert });
});

app.post('/api/alerts/:id/clear', requireAuth, async (req, res) => {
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

app.post('/api/schedules', requireAuth, async (req, res) => {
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

app.delete('/api/schedules/:id', requireAuth, async (req, res) => {
  const deleted = await Schedule.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ ok: false, message: 'Không tìm thấy lịch hẹn.' });
  broadcast('schedules_changed', { id: deleted._id });
  res.json({ ok: true });
});

app.post('/api/voice-command', requireAuth, async (req, res) => {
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

  const result = await parseVoiceCommand({ text, audioBase64, mimeType });
  const cmd = { source: 'voice' };
  const expected = {};

  if (typeof result.actions.light === 'boolean') {
    cmd.light = result.actions.light;
    expected.light = result.actions.light;
  }
  if (typeof result.actions.fan === 'boolean') {
    cmd.fan = result.actions.fan;
    expected.fan = result.actions.fan;
  }
  if (result.actions.mode === 'AUTO' || result.actions.mode === 'MANUAL') {
    cmd.mode = result.actions.mode;
    expected.mode = result.actions.mode;
  }

  if (Object.keys(expected).length > 0) {
    const { state: currentState } = await ensureDefaults();
    if (!serializeState(currentState)?.online) {
      result.reply_code = 'DEVICE_OFFLINE';
      result.reply_text = 'Thiết bị ES3C28P đang ngoại tuyến, không thể thực hiện lệnh ngay lúc này.';
    } else {
      lastCommandActor = { username: req.user?.username || 'admin', at: Date.now() };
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

  res.json(result);
});

app.get('/api/voice-logs', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
  const rows = await VoiceLog.find().sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows);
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
    const { state: initialState } = await ensureDefaults();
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
        const state = await DeviceState.findOne({ deviceId: DEFAULT_DEVICE_ID });
        if (!state) return;
        const serialized = serializeState(state);
        if (!serialized.online && (lastBroadcastOnline || state.online)) {
          lastBroadcastOnline = false;
          if (state.online) {
            await DeviceState.updateOne({ deviceId: DEFAULT_DEVICE_ID }, { $set: { online: false } });
          }
          broadcast('state', { ...serialized, online: false });
        } else {
          lastBroadcastOnline = Boolean(serialized.online);
        }
      } catch (err) {
        console.error('[Heartbeat Check]', err.message);
      }
    }, 10000);

    server.listen(PORT, '0.0.0.0', () => {
      console.log(`[HTTP/WS] Smart Room Server running at http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[Startup Error]', err.message);
    process.exit(1);
  }
}

start();
