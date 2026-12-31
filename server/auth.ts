import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { loadFirebaseProjectId } from './config.ts';
import {
  appendLoginHistory,
  getDb,
  hasPermission,
  recordActiveSession,
  sanitizePortalUser,
  saveDb,
  updateSessionLastSeen,
  userIdentifier,
  type PermissionKey,
  type PortalUser,
  type PublicPortalUser,
  type UserRole,
} from './store.ts';

export interface AuthenticatedRequest extends Request {
  portalUser?: PublicPortalUser;
  portalUserKey?: string;
  sessionJti?: string;
  requestIp?: string;
  gmailAccessToken?: string;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const PROJECT_ID = loadFirebaseProjectId();
const LOCAL_JWT_ISSUER = 'transport-systems-portal';
const LOCAL_JWT_AUDIENCE = 'transport-systems-portal';
const LOCAL_SESSION_TTL_SECONDS = 12 * 3600;
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  console.warn(
    '[auth] WARNING: SESSION_SECRET is not set in production. Local session tokens will reset on every restart/deploy. Set SESSION_SECRET in environment variables.'
  );
}
const LOCAL_SESSION_SECRET = crypto
  .createHash('sha256')
  .update(process.env.SESSION_SECRET || crypto.randomBytes(32))
  .digest();

const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const googleLoginLogThrottle = new Map<string, number>();

export function extractClientIp(req: Request): string {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .slice(0, 80);
}

export function extractUserAgent(req: Request): string {
  return String(req.headers['user-agent'] || '').trim().slice(0, 240);
}

export function hashScryptPassword(password: string): string {
  const salt = crypto.randomBytes(12).toString('base64url').slice(0, 16);
  const n = 32768;
  const r = 8;
  const p = 1;
  const derived = crypto.scryptSync(password, salt, 64, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
  return `scrypt:${n}:${r}:${p}$${salt}$${derived.toString('hex')}`;
}

export function verifyScryptPassword(password: string, stored: string): boolean {
  if (!password || !stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [meta, salt, expectedHex] = parts;
  if (!meta.startsWith('scrypt:') || !salt || !expectedHex) return false;
  const metaParts = meta.split(':');
  const n = Number(metaParts[1] || 32768);
  const r = Number(metaParts[2] || 8);
  const p = Number(metaParts[3] || 1);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || n < 1024 || n > 131072) {
    return false;
  }
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length < 16 || expected.length > 128) return false;
    const derived = crypto.scryptSync(password, salt, expected.length, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ---------- RFC 6238 TOTP MFA Helpers ----------
function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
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

function base32Decode(input: string): Buffer {
  const clean = String(input || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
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

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(accountName: string, secret: string): string {
  const issuer = 'Transport Systems LLC';
  const label = `${issuer}:${accountName}`;
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

function totpForCounter(key: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  buf.writeUInt32BE(high, 0);
  buf.writeUInt32BE(low, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const normalizedCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalizedCode)) return false;
  const key = base32Decode(secret);
  if (key.length < 10) return false;
  const counter = Math.floor(Date.now() / 1000 / 30);
  const expectedBuf = Buffer.from(normalizedCode, 'utf8');
  let matched = false;
  for (let delta = -1; delta <= 1; delta += 1) {
    const candidate = Buffer.from(totpForCounter(key, counter + delta), 'utf8');
    if (candidate.length === expectedBuf.length && crypto.timingSafeEqual(candidate, expectedBuf)) {
      matched = true;
    }
  }
  return matched;
}

export async function issueLocalSessionToken(
  user: PortalUser,
  meta: { ip?: string; userAgent?: string } = {}
): Promise<{ token: string; jti: string }> {
  const key = userIdentifier(user);
  const jti = crypto.randomUUID();
  const now = Date.now() / 1000;
  const tv = Number(user.token_version || 0);
  const token = await new SignJWT({
    sub: key,
    role: user.role,
    provider: 'local',
    jti,
    tv,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(LOCAL_JWT_ISSUER)
    .setAudience(LOCAL_JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${LOCAL_SESSION_TTL_SECONDS}s`)
    .sign(LOCAL_SESSION_SECRET);

  recordActiveSession({
    jti,
    user_key: key,
    user_name: user.full_name || key,
    role: user.role,
    provider: 'local',
    ip: String(meta.ip || 'unknown').slice(0, 80),
    user_agent: String(meta.userAgent || '').slice(0, 240),
    created_at: now,
    last_seen_at: now,
    expires_at: now + LOCAL_SESSION_TTL_SECONDS,
    revoked_at: null,
    revoked_by: null,
  });

  return { token, jti };
}

export function findUserRecord(identifier: string): { key: string; user: PortalUser } | null {
  const normalized = String(identifier || '').trim().toLowerCase();
  if (!normalized) return null;
  const users = getDb().users;
  if (users[normalized]) {
    return { key: normalized, user: users[normalized] };
  }
  for (const [key, user] of Object.entries(users)) {
    if ((user.username || '').toLowerCase() === normalized || (user.email || '').toLowerCase() === normalized) {
      return { key, user };
    }
  }
  return null;
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  req.requestIp = extractClientIp(req);
  const authHeader = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    res.status(401).json({ error: 'Unauthorized: sign in to access this resource.' });
    return;
  }
  const token = match[1].trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: missing session token.' });
    return;
  }

  // 1. Check HS256 portal local session token first
  try {
    const { payload } = await jwtVerify(token, LOCAL_SESSION_SECRET, {
      algorithms: ['HS256'],
      issuer: LOCAL_JWT_ISSUER,
      audience: LOCAL_JWT_AUDIENCE,
    });
    const sub = String(payload.sub || '').trim().toLowerCase();
    const found = findUserRecord(sub);
    if (!found) {
      res.status(401).json({ error: 'Unauthorized: account no longer exists.' });
      return;
    }
    if (found.user.status === 'deactivated') {
      res.status(403).json({ error: 'This account has been deactivated. Contact an administrator.' });
      return;
    }
    const tokenVersion = Number(payload.tv || 0);
    const currentVersion = Number(found.user.token_version || 0);
    if (tokenVersion !== currentVersion) {
      res.status(401).json({ error: 'Session revoked. Please sign in again.' });
      return;
    }
    const jti = typeof payload.jti === 'string' ? payload.jti : '';
    if (jti) {
      const sessions = getDb().activeSessions || [];
      const rec = sessions.find((s) => s.jti === jti);
      if (rec?.revoked_at) {
        res.status(401).json({ error: 'Session revoked. Please sign in again.' });
        return;
      }
      if (rec) {
        updateSessionLastSeen(jti, 60);
      }
      req.sessionJti = jti;
    }
    req.portalUser = sanitizePortalUser(found.user);
    req.portalUserKey = found.key;
    next();
    return;
  } catch {
    // Not a local HS256 session token — fall through to Firebase ID token verification.
  }

  // 2. Verify Firebase Google Sign-In ID token
  if (!PROJECT_ID) {
    res.status(500).json({ error: 'Authentication project is not configured on the server.' });
    return;
  }

  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
    });
    const email = String(payload.email || '').trim().toLowerCase();
    const displayName = String(payload.name || email.split('@')[0] || 'Portal User').trim();
    if (!email) {
      res.status(401).json({ error: 'Unauthorized: verified account email is missing.' });
      return;
    }

    const db = getDb();
    const existing = findUserRecord(email);
    let user = existing?.user;
    let userKey = existing?.key || email;
    const now = Date.now() / 1000;
    let changed = false;

    if (!user) {
      const hasAnyAdmin = Object.values(db.users).some((u) => u.role === 'admin' && u.status === 'Active');
      user = {
        email,
        auth_provider: 'google',
        full_name: displayName,
        role: hasAnyAdmin ? 'viewer' : 'admin',
        status: 'Active',
        last_login_at: now,
        created_at: now,
        updated_at: now,
      };
      db.users[email] = user;
      userKey = email;
      changed = true;
    } else if (user.status === 'deactivated') {
      res.status(403).json({ error: 'This account has been deactivated. Contact an administrator.' });
      return;
    } else if (!user.last_login_at || now - user.last_login_at > 900) {
      user.last_login_at = now;
      changed = true;
    }

    if (changed) saveDb();

    const lastLogged = googleLoginLogThrottle.get(userKey) || 0;
    if (now - lastLogged > 900) {
      googleLoginLogThrottle.set(userKey, now);
      appendLoginHistory({
        identifier: email,
        user_name: user.full_name || displayName,
        provider: 'google',
        outcome: 'success',
        reason: 'Google Sign-In verified',
        ip: req.requestIp,
        user_agent: extractUserAgent(req),
      });
    }

    req.portalUser = sanitizePortalUser(user);
    req.portalUserKey = userKey;
    const gmailHeader = String(req.headers['x-gmail-access-token'] || '').trim();
    if (gmailHeader) {
      req.gmailAccessToken = gmailHeader;
    }
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: session expired or invalid. Please sign in again.' });
  }
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = req.portalUser;
    if (!user || !allowed.includes(user.role)) {
      res.status(403).json({ error: 'Forbidden: insufficient permissions for this action.' });
      return;
    }
    next();
  };
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = req.portalUser;
    if (!user || !hasPermission(user.role, permission)) {
      res.status(403).json({ error: 'Forbidden: your role does not have permission for this action.' });
      return;
    }
    next();
  };
}
