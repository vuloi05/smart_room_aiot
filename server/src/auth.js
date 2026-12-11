import crypto from 'crypto';
import { AuthUser, AppMeta } from './models.js';

const TOKEN_TTL_SECONDS = 7 * 24 * 3600; // 7 ngay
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

  const userCount = await AuthUser.countDocuments();
  if (userCount === 0) {
    const adminUser = (process.env.ADMIN_USERNAME || 'admin').trim();
    const adminPass = process.env.ADMIN_PASSWORD || 'smartroom2026';
    await AuthUser.create({
      username: adminUser,
      passwordHash: hashPassword(adminPass),
      displayName: 'Quản trị phòng',
      role: 'admin'
    });
    console.log(`[Auth] Đã khởi tạo tài khoản quản trị mặc định: username="${adminUser}"`);
  }
}

export function signToken(userPayload) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    sub: String(userPayload._id || userPayload.id || userPayload.username),
    username: userPayload.username,
    displayName: userPayload.displayName || userPayload.username,
    role: userPayload.role || 'admin',
    iat: nowSec,
    exp: nowSec + TOKEN_TTL_SECONDS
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

export function verifyToken(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [encodedHeader, encodedPayload, encodedSig] = parts;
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
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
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
  const payload = verifyToken(token);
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
