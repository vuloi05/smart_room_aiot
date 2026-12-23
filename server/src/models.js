import mongoose from 'mongoose';

const TelemetryLogSchema = new mongoose.Schema(
  {
    schemaVersion: { type: Number, default: 1 },
    deviceId: { type: String, required: true },
    temp: { type: Number, required: true },
    humid: { type: Number, required: true },
    lux: { type: Number, default: null },
    motion: { type: Number, default: null },
    light: { type: Boolean, default: false },
    fan: { type: Boolean, default: false },
    mode: { type: String, default: 'AUTO' },
    mock: { type: Boolean, default: false },
    ts: { type: Number, required: true }
  },
  { timestamps: true, collection: 'telemetry_logs' }
);

// Slide 3.3.4: Compound index (deviceId, ts desc) + TTL tu xoa du lieu cu sau 30 ngay
TelemetryLogSchema.index({ deviceId: 1, ts: -1 });
TelemetryLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

const DeviceStateSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, unique: true },
    light: { type: Boolean, default: false },
    fan: { type: Boolean, default: false },
    mode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' },
    online: { type: Boolean, default: false },
    sensorsConnected: { type: Boolean, default: false },
    lastSeen: { type: Date, default: null },
    latestTelemetry: { type: mongoose.Schema.Types.Mixed, default: null },
    meta: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true, collection: 'device_states' }
);

const RoomConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    tempThreshold: { type: Number, default: 30.0 },
    luxThreshold: { type: Number, default: 120 },
    pirTimeoutSec: { type: Number, default: 15 },
    mode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' }
  },
  { timestamps: true, collection: 'room_configs' }
);

const AlertSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, index: true },
    type: { type: String, required: true },
    severity: { type: String, default: 'warning' },
    status: {
      type: String,
      enum: ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED'],
      default: 'ACTIVE',
      index: true
    },
    message: { type: String, required: true },
    value: { type: Number, default: null },
    acknowledgedAt: { type: Date, default: null },
    clearedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: 'alerts' }
);

const VoiceLogSchema = new mongoose.Schema(
  {
    deviceId: { type: String, default: 'web-client' },
    transcript: { type: String, required: true },
    actions: { type: mongoose.Schema.Types.Mixed, required: true },
    replyCode: { type: String, required: true },
    replyText: { type: String, required: true },
    provider: { type: String, default: 'rule-fallback' }
  },
  { timestamps: true, collection: 'voice_logs' }
);

// ETSI EN 303 645 (5.8, 5.11) & Luat BVDLCN 2025: Tu dong xoa du lieu giong noi sau 30 ngay
VoiceLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

const AuditLogSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, index: true },
    source: {
      type: String,
      enum: ['web', 'touch', 'voice', 'auto', 'schedule', 'boot', 'sync', 'system'],
      default: 'system'
    },
    actor: { type: String, default: 'ES3C28P' },
    summary: { type: String, required: true },
    light: { type: Boolean, default: false },
    fan: { type: Boolean, default: false },
    mode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' }
  },
  { timestamps: true, collection: 'audit_logs' }
);

// Tu dong xoa nhat ky hoat dong sau 30 ngay
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

const ScheduleSchema = new mongoose.Schema(
  {
    deviceId: { type: String, default: 'es3c28p-01' },
    title: { type: String, required: true },
    kind: { type: String, enum: ['countdown', 'daily'], required: true },
    target: { type: String, enum: ['light', 'fan', 'all'], required: true },
    action: { type: String, enum: ['ON', 'OFF'], required: true },
    runAt: { type: Date, default: null },
    timeOfDay: { type: String, default: '' }, // "HH:mm"
    enabled: { type: Boolean, default: true },
    lastRunKey: { type: String, default: '' },
    createdBy: { type: String, default: 'admin' }
  },
  { timestamps: true, collection: 'schedules' }
);

const AuthUserSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, unique: true, trim: true },
    passwordHash: { type: String, required: true },
    displayName: { type: String, default: 'Quản trị phòng' },
    role: { type: String, enum: ['admin', 'viewer', 'user'], default: 'admin' },
    mustChangePassword: { type: Boolean, default: false },
    totpEnabled: { type: Boolean, default: false },
    totpSecretEnc: { type: String, default: '' },
    totpPendingSecretEnc: { type: String, default: '' },
    totpLastUsedStep: { type: Number, default: -1 },
    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null }
  },
  { timestamps: true, collection: 'auth_users' }
);

const AppMetaSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: String, required: true }
  },
  { timestamps: true, collection: 'app_meta' }
);

export const TelemetryLog = mongoose.model('TelemetryLog', TelemetryLogSchema);
export const DeviceState = mongoose.model('DeviceState', DeviceStateSchema);
export const RoomConfig = mongoose.model('RoomConfig', RoomConfigSchema);
export const Alert = mongoose.model('Alert', AlertSchema);
export const VoiceLog = mongoose.model('VoiceLog', VoiceLogSchema);
export const AuditLog = mongoose.model('AuditLog', AuditLogSchema);
export const Schedule = mongoose.model('Schedule', ScheduleSchema);
export const AuthUser = mongoose.model('AuthUser', AuthUserSchema);
export const AppMeta = mongoose.model('AppMeta', AppMetaSchema);
