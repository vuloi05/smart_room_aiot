import crypto from 'crypto';
import { AuthUser, AppMeta } from './models.js';

export const JWT_ISSUER = 'smart-room-aiot';
export const JWT_AUDIENCE = 'smart-room-clients';
export const ACCESS_TOKEN_TTL_SECONDS = Math.max(300, Number(process.env.JWT_TTL_SEC || 3600)); // 1 gio mac dinh
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 3600; // 7 ngay
export const PREAUTH_TOKEN_TTL_SECONDS = 300; // 5 phut cho buoc nhap TOTP
export const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'smartroom2026';
export const DEFAULT_VIEWER_USERNAME = process.env.VIEWER_USERNAME || 'viewer';
export const DEFAULT_VIEWER_PASSWORD = process.env.VIEWER_PASSWORD || 'viewer2026';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000; // 5 phut
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQ = 20;
const authIpBuckets = new Map();

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

let runtimeJwtSecret = '';

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input) {
  const normalized = String(input).replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

function getEncryptionKey() {
  return crypto.createHash('sha256').update(`totp:${runtimeJwtSecret}`).digest();
}

export function encryptSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(enc) {
  if (!enc || typeof enc !== 'string') return '';
  const parts = enc.split(':');
  if (parts.length !== 3) return '';
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

// ============================================================================
// RFC 6238 TOTP (Base32 + HMAC-SHA1 + dynamic truncation + chong replay)
// ============================================================================

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str) {
  const clean = String(str || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

export function computeTotp(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(secretBase32, rawCode, lastUsedStep = -1, window = 1) {
  const code = String(rawCode || '').trim();
  if (!/^\d{6}$/.test(code) || !secretBase32) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  const currentStep = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS);
  const codeBuf = Buffer.from(code);

  for (let delta = -window; delta <= window; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = computeTotp(secretBase32, step);
    const expectedBuf = Buffer.from(expected);
    if (codeBuf.length === expectedBuf.length && crypto.timingSafeEqual(codeBuf, expectedBuf)) {
      if (step <= lastUsedStep) {
        return { valid: false, reason: 'REPLAY_DETECTED', step };
      }
      return { valid: true, step };
    }
  }
  return { valid: false, reason: 'MISMATCH' };
}

export function buildOtpAuthUri({ username, secret, issuer = 'SmartRoom-IT4735' }) {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS)
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ============================================================================
// Khoi tao Auth & tai khoan mac dinh (admin + viewer cho RBAC 403)
// ============================================================================

export async function initAuthSystem() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    runtimeJwtSecret = process.env.JWT_SECRET.trim();
  } else {
    let meta = await AppMeta.findOne({ key: 'jwt_secret' });
    if (!meta || !meta.value) {
      const generated = crypto.randomBytes(32).toString('hex');
      meta = await AppMeta.findOneAndUpdate(
        { key: 'jwt_secret' },
        { $setOnInsert: { key: 'jwt_secret', value: generated } },
        { upsert: true, new: true }
      );
    }
    runtimeJwtSecret = meta.value;
  }

  const adminUser = (process.env.ADMIN_USERNAME || 'admin').trim();
  let existingAdmin = await AuthUser.findOne({ username: adminUser });
  if (!existingAdmin) {
    existingAdmin = await AuthUser.create({
      username: adminUser,
      passwordHash: hashPassword(DEFAULT_ADMIN_PASSWORD),
      displayName: 'Quản trị phòng',
      role: 'admin',
      mustChangePassword: DEFAULT_ADMIN_PASSWORD === 'smartroom2026'
    });
    console.log(`[Auth] Đã khởi tạo tài khoản quản trị: username="${adminUser}"`);
  } else if (
    !existingAdmin.mustChangePassword &&
    verifyPassword('smartroom2026', existingAdmin.passwordHash)
  ) {
    existingAdmin.mustChangePassword = true;
    await existingAdmin.save();
  }

  const existingViewer = await AuthUser.findOne({ username: DEFAULT_VIEWER_USERNAME });
  if (!existingViewer) {
    await AuthUser.create({
      username: DEFAULT_VIEWER_USERNAME,
      passwordHash: hashPassword(DEFAULT_VIEWER_PASSWORD),
      displayName: 'Người xem (Chỉ đọc)',
      role: 'viewer',
      mustChangePassword: false
    });
    console.log(`[Auth] Đã khởi tạo tài khoản chỉ đọc (RBAC): username="${DEFAULT_VIEWER_USERNAME}"`);
  }
}

// ============================================================================
// JWT HS256 (iss, aud, exp, tokenType)
// ============================================================================

export function signToken(userPayload, { type = 'access', ttlSec } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const effectiveTtl =
    ttlSec ??
    (type === 'refresh'
      ? REFRESH_TOKEN_TTL_SECONDS
      : type === 'preauth'
        ? PREAUTH_TOKEN_TTL_SECONDS
        : ACCESS_TOKEN_TTL_SECONDS);

  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    tokenType: type,
    sub: String(userPayload._id || userPayload.id || userPayload.username),
    username: userPayload.username,
    displayName: userPayload.displayName || userPayload.username,
    role: userPayload.role || 'viewer',
    iat: nowSec,
    exp: nowSec + effectiveTtl
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', runtimeJwtSecret)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${signingInput}.${signature}`;
}

export function verifyToken(token, expectedType = 'access') {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [encodedHeader, encodedPayload, encodedSig] = parts;

    const header = JSON.parse(base64UrlDecode(encodedHeader));
    if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSig = crypto
      .createHmac('sha256', runtimeJwtSecret)
      .update(signingInput)
      .digest('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    const sigBuf = Buffer.from(encodedSig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(encodedPayload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;
    if (payload.iss !== JWT_ISSUER || payload.aud !== JWT_AUDIENCE) return null;
    if (expectedType && payload.tokenType !== expectedType) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const auth = req.headers?.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const payload = verifyToken(token, 'access');
  if (!payload) {
    return res.status(401).json({
      ok: false,
      error: 'UNAUTHORIZED',
      message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.'
    });
  }
  req.user = {
    username: payload.username,
    displayName: payload.displayName,
    role: payload.role
  };
  return next();
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Vui lòng đăng nhập để tiếp tục.'
      });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: 'Tài khoản của bạn không có quyền thực hiện thao tác này (chỉ xem).'
      });
    }
    return next();
  };
}

// ============================================================================
// Chong do mat khau (Rate Limit theo IP + Lockout theo tai khoan)
// ============================================================================

export function checkUserLockout(user) {
  if (!user || !user.lockedUntil) return { locked: false, retryAfterSec: 0 };
  const remainingMs = new Date(user.lockedUntil).getTime() - Date.now();
  if (remainingMs > 0) {
    return { locked: true, retryAfterSec: Math.ceil(remainingMs / 1000) };
  }
  return { locked: false, retryAfterSec: 0 };
}

export async function recordFailedAuth(user) {
  if (!user) return;
  const attempts = (user.failedLoginAttempts || 0) + 1;
  user.failedLoginAttempts = attempts;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    user.lockedUntil = new Date(Date.now() + LOCKOUT_MS);
  }
  await user.save();
}

export async function resetFailedAuth(user) {
  if (!user) return;
  if (user.failedLoginAttempts || user.lockedUntil) {
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    await user.save();
  }
}

export function authRateLimit(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  let bucket = authIpBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    authIpBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX_REQ) {
    const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
    return res.status(429).json({
      ok: false,
      error: 'TOO_MANY_REQUESTS',
      message: `Bạn thử đăng nhập quá nhanh. Vui lòng thử lại sau ${retryAfterSec} giây.`
    });
  }
  return next();
}
