// Vercel Serverless Function: /api/cloud-sync
// Zero-import, self-contained Node ESM/CJS compatible Supabase PostgreSQL + Storage proxy
// with cryptographic Firebase Admin ID Token verification (Web Crypto + Google JWKS).
// Keeps SUPABASE_SERVICE_ROLE_KEY strictly on the server (never exposed to browsers).

const DEFAULT_ADMIN_EMAIL = 'gyansaimathsiitcentertech@gmail.com';
const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0684384776';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const STORAGE_BUCKET = 'exam-images';
const DEFAULT_ADMIN_VAULT_BUCKET = 'admin-vault';
const DEFAULT_STORAGE_QUOTA_GB = 1024; // 1 TB = 1,024 GB
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB per question image
const MAX_VAULT_DIRECT_FILE_BYTES = 500 * 1024 * 1024; // 500 MB per direct signed upload
const MAX_VAULT_INLINE_BYTES = 3 * 1024 * 1024; // 3 MB for base64 fallback upload
const SAFE_VAULT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/mp4',
  'audio/wav'
]);
const BLOCKED_EXTENSIONS = new Set([
  'html', 'htm', 'svg', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'php', 'exe', 'bat', 'cmd', 'sh', 'ps1', 'dll'
]);
const DEFAULT_ALLOWED_HEADERS = 'Content-Type, Authorization, X-Requested-With, Accept';
const DEFAULT_ALLOWED_METHODS = 'GET, POST, OPTIONS';
const ADMIN_SESSION_COOKIE = 'gyansai_cloud_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PUBLIC_CONFIG_KEYS = new Set([
  'portal_settings',
  'portal_lock_state',
  'courses',
  'test_series',
  'batches',
  'study_materials',
  'notifications',
  'teachers_public'
]);
const ACTIVE_LOCK_REVISION = 7;
// One-way salted SHA-256 hash of the active Renewal Unlock Key (never stored in plain text)
const ACTIVE_RENEWAL_KEY_SHA256_HASH =
  'sha256$25232d4c4d3a90071e5896c7$b294a30c9d1eab149fb56527d5b97160770503c2fc8213bdf3b0c507cc69e514';

async function verifySaltedSha256UnlockKey(key: string, storedHash: string): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  const bytes = new TextEncoder().encode(`gyansai-lock-v1:${parts[1]}:${key.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const expected = Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  if (expected.length !== parts[2].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
  }
  return diff === 0;
}

const unlockAttemptTracker = new Map<string, { count: number; resetAt: number }>();

function checkUnlockRateLimit(req: any): { allowed: boolean; retryAfterSec?: number } {
  const fwd = req?.headers?.['x-forwarded-for'];
  const ip = (Array.isArray(fwd) ? fwd[0] : String(fwd || req?.socket?.remoteAddress || 'unknown'))
    .split(',')[0]
    .trim()
    .slice(0, 64);
  const now = Date.now();
  const entry = unlockAttemptTracker.get(ip);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true };
  }
  if (entry.count >= 10) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

function recordFailedUnlockAttempt(req: any): void {
  const fwd = req?.headers?.['x-forwarded-for'];
  const ip = (Array.isArray(fwd) ? fwd[0] : String(fwd || req?.socket?.remoteAddress || 'unknown'))
    .split(',')[0]
    .trim()
    .slice(0, 64);
  const now = Date.now();
  const entry = unlockAttemptTracker.get(ip);
  if (!entry || entry.resetAt <= now) {
    unlockAttemptTracker.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

let cachedJwks: { keys: Record<string, any>[]; fetchedAt: number } | null = null;

function getEnv(key: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const raw = (proc?.env?.[key] || '').trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function getRequestHost(req: any): string {
  const fwdHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
  return String(Array.isArray(fwdHost) ? fwdHost[0] : fwdHost)
    .split(',')[0]
    .trim()
    .toLowerCase();
}

function isTrustedOrigin(origin: string | undefined, req: any): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

  const originHost = parsed.host.toLowerCase();
  const originHostname = parsed.hostname.toLowerCase();
  const reqHost = getRequestHost(req);
  if (reqHost && originHost === reqHost) return true;
  if (originHostname === 'localhost' || originHostname === '127.0.0.1') return true;

  const knownPortalHosts = [
    'gyansaipp.vercel.app',
    'ais-dev-f7jpkmgt4fqk7n2ogmc4x2-740969633609.asia-southeast1.run.app',
    'ais-pre-f7jpkmgt4fqk7n2ogmc4x2-740969633609.asia-southeast1.run.app'
  ];
  if (parsed.protocol === 'https:' && knownPortalHosts.includes(originHostname)) return true;

  const configured = [getEnv('ALLOWED_ORIGINS'), getEnv('APP_URL')]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map(item => item.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
  return configured.includes(origin.trim().replace(/\/+$/, '').toLowerCase());
}

function applyCorsHeaders(
  req: any,
  res: any,
  options: { methods?: string; resourcePolicy?: 'same-origin' | 'same-site' | 'cross-origin' } = {}
): boolean {
  const methods = options.methods || DEFAULT_ALLOWED_METHODS;
  const resourcePolicy = options.resourcePolicy || 'same-site';
  const rawOrigin = req?.headers?.origin;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  const trusted = isTrustedOrigin(origin, req);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Cross-Origin-Resource-Policy', resourcePolicy);
  res.setHeader('Vary', 'Origin');

  if (origin && trusted) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', DEFAULT_ALLOWED_HEADERS);
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    if (origin && !trusted) {
      res.status(403).json({ success: false, error: 'Origin not allowed' });
      return true;
    }
    res.status(204).end();
    return true;
  }

  if (origin && !trusted && req.method !== 'GET') {
    res.status(403).json({ success: false, error: 'Cross-origin request blocked' });
    return true;
  }
  return false;
}

function stripDangerousKeys(value: unknown, depth = 0): any {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map(item => stripDangerousKeys(item, depth + 1));
  }
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = stripDangerousKeys(v, depth + 1);
  }
  return clean;
}

function getValidatedSupabaseConfig(): { url: string; serviceKey: string } | null {
  const rawUrl = getEnv('SUPABASE_URL').replace(/\/+$/, '');
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY') || getEnv('SUPABASE_SECRET_KEY');
  if (!rawUrl || !serviceKey) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Block loopback and private/link-local addresses (SSRF protection)
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return { url: `${parsed.protocol}//${parsed.host}`, serviceKey };
  } catch {
    return null;
  }
}

function sanitizeId(raw: unknown, prefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  return cleaned || `${prefix}-${Date.now()}`;
}

function stripPgControlChars(val: string): string {
  return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function deepSanitizeForPostgres<T>(value: T): T {
  if (typeof value === 'string') {
    return stripPgControlChars(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => deepSanitizeForPostgres(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[stripPgControlChars(k)] = deepSanitizeForPostgres(v);
    }
    return out as T;
  }
  return value;
}

function clampStr(val: unknown, max: number): string {
  if (val === undefined || val === null) return '';
  return stripPgControlChars(String(val)).slice(0, max);
}

function safeInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback === 0 ? 0 : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(n)));
  return clamped === 0 ? 0 : clamped;
}

function getStorageQuotaGb(): number {
  const envVal = Number(getEnv('STORAGE_QUOTA_GB'));
  if (Number.isFinite(envVal) && envVal >= 1 && envVal <= 102400) {
    return Math.round(envVal);
  }
  return DEFAULT_STORAGE_QUOTA_GB;
}

function getAdminVaultBucket(): string {
  const raw = getEnv('ADMIN_STORAGE_BUCKET');
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || DEFAULT_ADMIN_VAULT_BUCKET;
}

function sanitizeVaultFolder(raw: unknown): string {
  const cleaned = String(raw || 'General')
    .trim()
    .replace(/\.\./g, '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 60);
  return cleaned || 'General';
}

function sanitizeVaultFileName(raw: unknown): { displayName: string; safeKeyName: string; ext: string } | null {
  const base = String(raw || '')
    .trim()
    .replace(/^.*[/\\]/, '')
    .replace(/\.\./g, '');
  if (!base) return null;
  const dotIdx = base.lastIndexOf('.');
  const rawExt = dotIdx > 0 ? base.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  if (rawExt && BLOCKED_EXTENSIONS.has(rawExt)) return null;
  const stem = (dotIdx > 0 ? base.slice(0, dotIdx) : base)
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'file';
  const ext = rawExt.slice(0, 12);
  const safeKeyName = ext ? `${stem}.${ext}` : stem;
  return {
    displayName: base.slice(0, 140),
    safeKeyName,
    ext
  };
}

function inferVaultCategory(mimeType: string, ext: string): 'Images' | 'Documents' | 'Media' | 'Archives' {
  const m = mimeType.toLowerCase();
  if (m.startsWith('image/')) return 'Images';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'Media';
  if (m.includes('zip') || ext === 'zip') return 'Archives';
  return 'Documents';
}

async function sbStorageFetch(
  cfg: { url: string; serviceKey: string },
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: BodyInit | null } = {}
): Promise<Response> {
  const method = options.method || 'GET';
  const extra = options.headers || {};
  const url = `${cfg.url}/storage/v1/${path}`;
  const firstUseBearer = isJwtLike(cfg.serviceKey) || cachedUseBearerForSecret === true;
  let res = await fetch(url, {
    method,
    headers: buildSupabaseHeaders(cfg.serviceKey, extra, firstUseBearer),
    ...(options.body !== undefined ? { body: options.body } : {})
  });
  if ((res.status === 401 || res.status === 403) && !isJwtLike(cfg.serviceKey)) {
    const flipped = !firstUseBearer;
    const retryRes = await fetch(url, {
      method,
      headers: buildSupabaseHeaders(cfg.serviceKey, extra, flipped),
      ...(options.body !== undefined ? { body: options.body } : {})
    });
    if (retryRes.ok) cachedUseBearerForSecret = flipped;
    res = retryRes;
  }
  return res;
}

function parseJsonBody(rawBody: unknown): Record<string, any> | null {
  if (!rawBody) return null;
  if (typeof rawBody === 'string') {
    const parsed = JSON.parse(rawBody);
    return parsed && typeof parsed === 'object' ? stripDangerousKeys(parsed) : null;
  }
  if (typeof rawBody === 'object') {
    return stripDangerousKeys(rawBody);
  }
  return null;
}

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson(input: string): Record<string, any> | null {
  try {
    const bytes = base64UrlToUint8Array(input);
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function getFirebaseJwks(forceRefresh = false): Promise<Record<string, any>[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && now - cachedJwks.fetchedAt < 3600_000) {
    return cachedJwks.keys;
  }
  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new Error('Failed to load Firebase public signing keys.');
  }
  const body = (await res.json()) as { keys?: Record<string, any>[] };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  cachedJwks = { keys, fetchedAt: now };
  return keys;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

function parseCookies(req: any): Record<string, string> {
  const raw = req?.headers?.cookie || req?.headers?.Cookie || '';
  const header = Array.isArray(raw) ? raw.join('; ') : String(raw);
  const out: Record<string, string> = {};
  if (!header) return out;
  header.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx <= 0) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  });
  return out;
}

function isLocalHttpRequest(req: any): boolean {
  const host = getRequestHost(req);
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return (host.startsWith('localhost') || host.startsWith('127.0.0.1')) && proto !== 'https';
}

function setAdminSessionCookie(req: any, res: any, token: string): void {
  const isLocalHttp = isLocalHttpRequest(req);
  const cookieAttrs = isLocalHttp
    ? `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/api/cloud-sync; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax`
    : `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/api/cloud-sync; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.setHeader('Set-Cookie', cookieAttrs);
}

function clearAdminSessionCookie(req: any, res: any): void {
  const isLocalHttp = isLocalHttpRequest(req);
  const cookieAttrs = isLocalHttp
    ? `${ADMIN_SESSION_COOKIE}=; Path=/api/cloud-sync; Max-Age=0; HttpOnly; SameSite=Lax`
    : `${ADMIN_SESSION_COOKIE}=; Path=/api/cloud-sync; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.setHeader('Set-Cookie', cookieAttrs);
}

async function deriveHmacKey(cfg: { url: string; serviceKey: string }): Promise<CryptoKey> {
  const secretMaterial = getEnv('ADMIN_SESSION_SECRET') || cfg.serviceKey;
  const seedBytes = new TextEncoder().encode(`gyansai-cloud-session-v1:${cfg.url}:${secretMaterial}`);
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', seedBytes);
  return globalThis.crypto.subtle.importKey(
    'raw',
    hashBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

interface SignedAdminTokenPayload {
  kind: 'session' | 'device_pair';
  sub: string;
  email: string;
  ver: number;
  iat: number;
  exp: number;
}

async function signServerAdminToken(
  cfg: { url: string; serviceKey: string },
  payload: SignedAdminTokenPayload
): Promise<string> {
  const key = await deriveHmacKey(cfg);
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = uint8ArrayToBase64Url(payloadBytes);
  const signingInput = new TextEncoder().encode(`gs1.${payloadB64}`);
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, signingInput);
  const sigB64 = uint8ArrayToBase64Url(new Uint8Array(sigBuf));
  return `gs1.${payloadB64}.${sigB64}`;
}

async function verifyServerAdminToken(
  cfg: { url: string; serviceKey: string },
  token: string,
  expectedKind: 'session' | 'device_pair'
): Promise<{ ok: true; payload: SignedAdminTokenPayload } | { ok: false; error: string }> {
  if (!token || token.length > 2048 || !token.startsWith('gs1.')) {
    return { ok: false, error: 'Invalid cloud session token.' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'gs1') {
    return { ok: false, error: 'Malformed cloud session token.' };
  }
  try {
    const key = await deriveHmacKey(cfg);
    const signingInput = new TextEncoder().encode(`gs1.${parts[1]}`);
    const sigBytes = base64UrlToUint8Array(parts[2]);
    const valid = await globalThis.crypto.subtle.verify('HMAC', key, sigBytes, signingInput);
    if (!valid) {
      return { ok: false, error: 'Invalid cloud session signature.' };
    }
    const payload = decodeBase64UrlJson(parts[1]) as SignedAdminTokenPayload | null;
    if (!payload || payload.kind !== expectedKind) {
      return { ok: false, error: 'Wrong token type.' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { ok: false, error: 'Cloud session expired. Please reconnect once.' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'Unable to verify cloud session token.' };
  }
}

async function hashPasscodePbkdf2(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$100000$${uint8ArrayToBase64Url(salt)}$${uint8ArrayToBase64Url(new Uint8Array(derived))}`;
}

async function verifyPasscodePbkdf2(password: string, stored: string): Promise<boolean> {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 500000) return false;
  try {
    const salt = base64UrlToUint8Array(parts[2]);
    const expected = base64UrlToUint8Array(parts[3]);
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await globalThis.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      keyMaterial,
      expected.length * 8
    );
    return timingSafeEqualBytes(new Uint8Array(derived), expected);
  } catch {
    return false;
  }
}

interface AdminAuthConfigRecord {
  passcodeHash?: string;
  sessionVersion: number;
  updatedAt?: string;
}

async function getAdminAuthConfig(
  cfg: { url: string; serviceKey: string }
): Promise<{ tableReady: boolean; record: AdminAuthConfigRecord }> {
  try {
    const res = await sbRest(cfg, 'portal_cloud_config?select=payload&id=eq.admin_auth&limit=1');
    if (!res.ok) {
      return { tableReady: false, record: { sessionVersion: 1 } };
    }
    const rows = (await res.json()) as Array<{ payload?: Record<string, any> }>;
    const payload = Array.isArray(rows) && rows[0]?.payload && typeof rows[0].payload === 'object'
      ? rows[0].payload
      : {};
    return {
      tableReady: true,
      record: {
        passcodeHash: typeof payload.passcodeHash === 'string' ? payload.passcodeHash : undefined,
        sessionVersion: typeof payload.sessionVersion === 'number' && payload.sessionVersion >= 1 ? payload.sessionVersion : 1,
        updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined
      }
    };
  } catch {
    return { tableReady: false, record: { sessionVersion: 1 } };
  }
}

async function saveAdminAuthConfig(
  cfg: { url: string; serviceKey: string },
  record: AdminAuthConfigRecord
): Promise<boolean> {
  try {
    const res = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        id: 'admin_auth',
        is_public: false,
        payload: {
          ...(record.passcodeHash ? { passcodeHash: record.passcodeHash } : {}),
          sessionVersion: record.sessionVersion || 1,
          updatedAt: new Date().toISOString()
        },
        updated_at: new Date().toISOString()
      }
    });
    return res.ok;
  } catch {
    return false;
  }
}

function getExpectedAdminEmail(): string {
  return (
    getEnv('ADMIN_EMAIL') ||
    getEnv('VITE_FIREBASE_ADMIN_EMAIL') ||
    DEFAULT_ADMIN_EMAIL
  ).toLowerCase();
}

/**
 * Cryptographically verifies a Firebase Auth Google ID token against Google's JWKS.
 */
async function verifyFirebaseIdToken(
  idToken: string
): Promise<{ ok: true; uid: string; email: string } | { ok: false; error: string }> {
  if (!idToken || idToken.length > 8192) {
    return { ok: false, error: 'Invalid authentication token.' };
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { ok: false, error: 'Malformed authentication token.' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    return { ok: false, error: 'Invalid token header or algorithm.' };
  }

  const projectId = getEnv('FIREBASE_PROJECT_ID') || getEnv('VITE_FIREBASE_PROJECT_ID') || DEFAULT_FIREBASE_PROJECT_ID;
  const expectedAdmin = getExpectedAdminEmail();

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, error: 'Admin session expired. Please refresh or reconnect Cloud Sync.' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { ok: false, error: 'Invalid token issue timestamp.' };
  }
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) {
    return { ok: false, error: 'Token does not belong to this portal project.' };
  }
  if (typeof payload.sub !== 'string' || !payload.sub) {
    return { ok: false, error: 'Invalid user identifier in token.' };
  }
  if (payload.email_verified !== true || typeof payload.email !== 'string') {
    return { ok: false, error: 'Verified admin Google account required.' };
  }
  if (payload.email.toLowerCase() !== expectedAdmin) {
    return { ok: false, error: 'Unauthorized account for admin cloud sync.' };
  }

  try {
    let keys = await getFirebaseJwks(false);
    let jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) {
      keys = await getFirebaseJwks(true);
      jwk = keys.find(k => k.kid === header.kid);
    }
    if (!jwk) {
      return { ok: false, error: 'Unable to match token signing key.' };
    }

    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToUint8Array(sigB64);
    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const valid = await globalThis.crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, dataBytes);
    if (!valid) {
      return { ok: false, error: 'Invalid admin token signature.' };
    }

    return { ok: true, uid: payload.sub, email: payload.email };
  } catch {
    return { ok: false, error: 'Unable to verify admin credentials right now.' };
  }
}

/**
 * Verifies Admin access via EITHER:
 * 1. Signed Server Admin Session Token (Authorization: Bearer gs1... or HttpOnly cookie with CSRF check), OR
 * 2. Verified Firebase Google ID Token (Authorization: Bearer eyJ...).
 */
async function verifyAdminRequest(
  req: any,
  cfg?: { url: string; serviceKey: string } | null
): Promise<{ ok: true; uid: string; email: string; authMethod: 'google' | 'session' } | { ok: false; error: string }> {
  const rawAuth = req?.headers?.authorization || req?.headers?.Authorization || '';
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : String(rawAuth);

  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.startsWith('gs1.')) {
      if (!cfg) return { ok: false, error: 'Cloud backend not configured.' };
      const verified = await verifyServerAdminToken(cfg, token, 'session');
      if (!verified.ok) return verified;
      const { record } = await getAdminAuthConfig(cfg);
      if (verified.payload.ver < record.sessionVersion) {
        return { ok: false, error: 'Device session was revoked. Please sign in again.' };
      }
      return {
        ok: true,
        uid: verified.payload.sub,
        email: verified.payload.email,
        authMethod: 'session'
      };
    }

    const googleRes = await verifyFirebaseIdToken(token);
    if (googleRes.ok) {
      return { ...googleRes, authMethod: 'google' };
    }
    return googleRes;
  }

  // Fallback: HttpOnly signed session cookie (enforces CSRF header on mutating POST requests)
  if (cfg) {
    const cookies = parseCookies(req);
    const cookieToken = cookies[ADMIN_SESSION_COOKIE];
    if (cookieToken && cookieToken.startsWith('gs1.')) {
      if (req.method !== 'GET') {
        const rawXrw = req?.headers?.['x-requested-with'] || req?.headers?.['X-Requested-With'] || '';
        const xrw = Array.isArray(rawXrw) ? rawXrw[0] : String(rawXrw);
        if (!xrw) {
          return { ok: false, error: 'Missing required CSRF verification header.' };
        }
      }
      const verified = await verifyServerAdminToken(cfg, cookieToken, 'session');
      if (!verified.ok) return verified;
      const { record } = await getAdminAuthConfig(cfg);
      if (verified.payload.ver < record.sessionVersion) {
        return { ok: false, error: 'Device session was revoked. Please sign in again.' };
      }
      return {
        ok: true,
        uid: verified.payload.sub,
        email: verified.payload.email,
        authMethod: 'session'
      };
    }
  }

  return { ok: false, error: 'Missing admin authentication. Unlock Admin Console or connect Cloud Sync.' };
}

let cachedUseBearerForSecret: boolean | null = null;

function isJwtLike(token: string): boolean {
  return token.split('.').length === 3 && token.startsWith('eyJ');
}

function getKeyKind(key: string): 'secret' | 'legacy-jwt' | 'publishable-wrong-key' | 'other' {
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable-wrong-key';
  if (isJwtLike(key)) return 'legacy-jwt';
  return 'other';
}

function buildSupabaseHeaders(
  serviceKey: string,
  extra: Record<string, string> = {},
  includeBearerOverride?: boolean
): Record<string, string> {
  const useBearer =
    includeBearerOverride !== undefined
      ? includeBearerOverride
      : isJwtLike(serviceKey) || cachedUseBearerForSecret === true;

  const headers: Record<string, string> = {
    apikey: serviceKey,
    'User-Agent': 'GyansaiPortalServer/1.0',
    ...extra
  };
  if (useBearer) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
}

async function sbRest(
  cfg: { url: string; serviceKey: string },
  pathWithQuery: string,
  options: { method?: string; body?: unknown; prefer?: string } = {}
): Promise<Response> {
  const extra: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (options.prefer) {
    extra.Prefer = options.prefer;
  }
  const url = `${cfg.url}/rest/v1/${pathWithQuery}`;
  const method = options.method || 'GET';
  const bodyStr = options.body !== undefined
    ? JSON.stringify(deepSanitizeForPostgres(options.body))
    : undefined;

  const firstUseBearer = isJwtLike(cfg.serviceKey) || cachedUseBearerForSecret === true;
  let res = await fetch(url, {
    method,
    headers: buildSupabaseHeaders(cfg.serviceKey, extra, firstUseBearer),
    ...(bodyStr !== undefined ? { body: bodyStr } : {})
  });

  // If gateway returns 401/403, retry once toggling Authorization: Bearer header for sb_secret_* compatibility
  if ((res.status === 401 || res.status === 403) && !isJwtLike(cfg.serviceKey)) {
    const flipped = !firstUseBearer;
    const retryRes = await fetch(url, {
      method,
      headers: buildSupabaseHeaders(cfg.serviceKey, extra, flipped),
      ...(bodyStr !== undefined ? { body: bodyStr } : {})
    });
    if (retryRes.ok) {
      cachedUseBearerForSecret = flipped;
    }
    res = retryRes;
  }

  return res;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Uploads a base64 image data URL into Supabase Storage (exam-images bucket) and returns its public CDN URL.
 * Rejects SVG/non-raster formats for XSS safety. Falls back to the original data URL if storage upload fails.
 */
async function uploadImageDataUrlToStorage(
  cfg: { url: string; serviceKey: string },
  examId: string,
  questionId: string,
  rawUrl: string
): Promise<string> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (!trimmed.startsWith('data:')) {
    // Allow only https:// or safe app-relative /api/ paths
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/api/')) {
      return trimmed.slice(0, 2000);
    }
    return '';
  }

  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return '';
  }

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Data = match[2].replace(/\s+/g, '');
  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };
  const ext = extMap[mimeType] || 'png';

  const bytes = base64ToUint8Array(base64Data);
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    return '';
  }

  const objectPath = `exams/${sanitizeId(examId, 'exam')}/${sanitizeId(questionId, 'q')}.${ext}`;
  const uploadUrl = `${cfg.url}/storage/v1/object/${STORAGE_BUCKET}/${objectPath}`;
  const uploadExtra = {
    'Content-Type': mimeType,
    'x-upsert': 'true'
  };
  const attemptUpload = async (useBearer: boolean): Promise<Response> =>
    fetch(uploadUrl, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.serviceKey, uploadExtra, useBearer),
      body: bytes
    });

  try {
    const firstUseBearer = isJwtLike(cfg.serviceKey) || cachedUseBearerForSecret === true;
    let uploadRes = await attemptUpload(firstUseBearer);
    if ((uploadRes.status === 401 || uploadRes.status === 403) && !isJwtLike(cfg.serviceKey)) {
      const retryRes = await attemptUpload(!firstUseBearer);
      if (retryRes.ok) {
        cachedUseBearerForSecret = !firstUseBearer;
        uploadRes = retryRes;
      }
    } else if (uploadRes.status >= 500 || uploadRes.status === 429) {
      // Transient storage hiccup: wait 250ms and retry once
      await new Promise(resolve => setTimeout(resolve, 250));
      const retryRes = await attemptUpload(firstUseBearer);
      if (retryRes.ok) uploadRes = retryRes;
    }
    if (uploadRes.ok) {
      return `${cfg.url}/storage/v1/object/public/${STORAGE_BUCKET}/${objectPath}`;
    }
  } catch {
    try {
      const firstUseBearer = isJwtLike(cfg.serviceKey) || cachedUseBearerForSecret === true;
      const retryRes = await attemptUpload(firstUseBearer);
      if (retryRes.ok) {
        return `${cfg.url}/storage/v1/object/public/${STORAGE_BUCKET}/${objectPath}`;
      }
    } catch {
      // Fall back to storing compressed data URL in PostgreSQL row if bucket hasn't been created yet
    }
  }

  // Fallback keeps question working even before bucket policy runs (only if under 900KB)
  return trimmed.length <= 900000 ? trimmed : '';
}

function rowToQuestion(row: Record<string, any>) {
  const imgUrl = row.question_image_url || row.question_image_path || undefined;
  const pos = safeInt(row.marks, 4, 0, 100);
  const neg = safeInt(row.negative_marks, -1, -100, 0);
  const qType = row.question_type === 'image' || (imgUrl && !row.question_text) ? 'image' : 'text';
  return {
    id: row.id,
    code: row.code || row.id,
    examId: row.exam_id,
    subject: row.subject || 'Mathematics',
    chapter: row.chapter || row.topic || 'General',
    topic: row.topic || row.chapter || 'General',
    type: row.type || 'single_choice',
    questionType: qType,
    difficulty: row.difficulty || 'Moderate',
    targetClass: row.target_class || '11th',
    folderId: row.folder_id || undefined,
    folderName: row.folder_name || undefined,
    tag: row.tag || undefined,
    questionText: row.question_text || '',
    questionImageUrl: imgUrl,
    questionImagePath: row.question_image_path || undefined,
    imageUrl: imgUrl,
    formulaNote: row.formula_note || undefined,
    options: Array.isArray(row.options) ? row.options : [],
    correctAnswer: row.correct_answer || 'A',
    marks: pos,
    negativeMarks: neg,
    marksPositive: pos,
    marksNegative: neg,
    explanation: row.explanation || '',
    createdAt: row.created_at ? String(row.created_at).split('T')[0] : new Date().toISOString().split('T')[0]
  };
}

function rowToExam(row: Record<string, any>, questions: any[]) {
  const pos = safeInt(row.positive_marks, 4, 0, 100);
  const neg = safeInt(row.negative_marks, -1, -100, 0);
  const createdStr = row.created_at ? String(row.created_at).split('T')[0] : new Date().toISOString().split('T')[0];
  const questionIds = questions.length > 0
    ? questions.map(q => q.id)
    : (Array.isArray(row.question_ids) ? row.question_ids : []);

  return {
    id: row.id,
    title: row.title,
    code: row.code,
    folderId: row.folder_id || 'folder-live',
    folderName: row.folder_name || `Class ${row.target_class || '11th'} Mathematics`,
    batchIds: [],
    targetClass: row.target_class || '11th',
    examCategory: row.exam_category || 'JEE Mains',
    durationMinutes: safeInt(row.duration_minutes, 60, 1, 600),
    totalMarks: safeInt(row.total_marks, questions.length * pos, 0, 10000),
    positiveMarks: pos,
    negativeMarks: neg,
    passPercentage: safeInt(row.pass_percentage, 35, 0, 100),
    status: row.status || 'Live',
    isPublic: row.is_public !== false,
    publicAccessUrl: `/?cbt=${encodeURIComponent(row.code || row.id)}`,
    questions,
    sections: [
      {
        id: 'sec-1',
        name: `Mathematics Section (Class ${row.target_class || '11th'})`,
        subject: 'Mathematics',
        questionIds,
        instructions: `+${pos} for correct answer, ${neg} for wrong response.`
      }
    ],
    startTime: createdStr,
    endTime: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().split('T')[0],
    instructions: Array.isArray(row.instructions) && row.instructions.length > 0
      ? row.instructions
      : [
          'Each question has four options with only ONE correct answer.',
          `Marking: +${pos} marks for correct response, ${neg} mark for wrong response.`
        ],
    createdAt: createdStr
  };
}

export default async function handler(req: any, res: any) {
  if (
    applyCorsHeaders(req, res, {
      methods: 'GET, POST, OPTIONS',
      resourcePolicy: 'same-site'
    })
  ) {
    return;
  }

  const cfg = getValidatedSupabaseConfig();
  const rawAction = req.method === 'GET' ? req.query?.action : (req.query?.action || '');
  const queryAction = (Array.isArray(rawAction) ? rawAction[0] : String(rawAction || '')).trim().toLowerCase();

  // Health check works even when Supabase is not configured yet and verifies DB reachability
  if (req.method === 'GET' && queryAction === 'health') {
    if (!cfg) {
      return res.status(200).json({
        success: true,
        configured: false,
        provider: 'none'
      });
    }
    const rawFast = req.query?.fast;
    const isFastCheck = (Array.isArray(rawFast) ? rawFast[0] : String(rawFast || '')).trim() === '1';
    if (isFastCheck) {
      return res.status(200).json({
        success: true,
        configured: true,
        provider: 'supabase'
      });
    }
    const keyKind = getKeyKind(cfg.serviceKey);
    try {
      const ping = await sbRest(cfg, 'portal_exams?select=id&limit=1');
      let dbError: string | undefined;
      if (!ping.ok) {
        const raw = await ping.text().catch(() => '');
        try {
          const parsed = JSON.parse(raw);
          dbError = String(parsed?.message || parsed?.error || parsed?.hint || raw).slice(0, 180);
        } catch {
          dbError = raw.slice(0, 180);
        }
      }
      return res.status(200).json({
        success: true,
        configured: true,
        provider: 'supabase',
        keyKind,
        dbReachable: ping.ok,
        dbStatus: ping.status,
        ...(dbError ? { dbError } : {})
      });
    } catch {
      return res.status(200).json({
        success: true,
        configured: true,
        provider: 'supabase',
        keyKind,
        dbReachable: false,
        dbError: 'Network error reaching Supabase URL.'
      });
    }
  }

  if (!cfg) {
    return res.status(503).json({
      success: false,
      configured: false,
      error: 'Free Supabase database is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables.'
    });
  }

  try {
    // =========================== GET ROUTES ===========================
    if (req.method === 'GET') {
      // 0. Session status check (?action=session-status) — restores persistent 30-day device cloud sync automatically
      if (queryAction === 'session-status') {
        const authCheck = await verifyAdminRequest(req, cfg);
        const envPasscode = getEnv('ADMIN_PASSCODE');
        const { tableReady, record } = await getAdminAuthConfig(cfg);
        const passwordConfigured = Boolean(envPasscode || record.passcodeHash);
        const needsPasswordClaim = !passwordConfigured && tableReady;

        if (authCheck.ok) {
          // If authenticated via Google token, also issue/refresh a 30-day HttpOnly session cookie so future refreshes need zero login
          let issuedToken: string | undefined;
          if (authCheck.authMethod === 'google') {
            const nowSec = Math.floor(Date.now() / 1000);
            issuedToken = await signServerAdminToken(cfg, {
              kind: 'session',
              sub: authCheck.uid,
              email: authCheck.email,
              ver: record.sessionVersion,
              iat: nowSec,
              exp: nowSec + SESSION_TTL_SECONDS
            });
            setAdminSessionCookie(req, res, issuedToken);
          }
          return res.status(200).json({
            success: true,
            authenticated: true,
            email: authCheck.email,
            authMethod: authCheck.authMethod,
            passwordConfigured,
            needsPasswordClaim,
            tableReady,
            ...(issuedToken ? { token: issuedToken } : {})
          });
        }

        return res.status(200).json({
          success: true,
          authenticated: false,
          passwordConfigured,
          needsPasswordClaim,
          tableReady
        });
      }

      // 0b. Public portal catalog & settings (?action=public-portal) — zero login required for students/devices
      if (queryAction === 'public-portal') {
        try {
          const cfgRes = await sbRest(cfg, 'portal_cloud_config?select=id,payload&is_public=eq.true&limit=20');
          if (!cfgRes.ok) {
            return res.status(200).json({ success: true, data: {} });
          }
          const rows = (await cfgRes.json()) as Array<{ id: string; payload: any }>;
          const out: Record<string, any> = {};
          (Array.isArray(rows) ? rows : []).forEach(row => {
            if (row?.id && PUBLIC_CONFIG_KEYS.has(row.id)) {
              out[row.id] = row.payload;
            }
          });
          return res.status(200).json({ success: true, data: out });
        } catch {
          return res.status(200).json({ success: true, data: {} });
        }
      }

      // 0c. Public Website Storage Lock Status (?action=portal-lock-status) — never exposes unlock key or hash
      if (queryAction === 'portal-lock-status') {
        try {
          const [lockRes, secretRes] = await Promise.all([
            sbRest(cfg, 'portal_cloud_config?select=payload&id=eq.portal_lock_state&limit=1').catch(() => null),
            sbRest(cfg, 'portal_cloud_config?select=id&id=eq.portal_lock_secret&limit=1').catch(() => null)
          ]);
          const lockRows = lockRes && lockRes.ok ? ((await lockRes.json().catch(() => [])) as Array<{ payload?: any }>) : [];
          const raw = Array.isArray(lockRows) ? lockRows[0]?.payload : null;
          const secretRows = secretRes && secretRes.ok ? ((await secretRes.json().catch(() => [])) as Array<{ id?: string }>) : [];
          const hasUnlockKey = true;

          if (!raw || typeof raw !== 'object' || Number(raw.lockRevision) < ACTIVE_LOCK_REVISION) {
            return res.status(200).json({
              success: true,
              hasSavedState: false,
              hasUnlockKey,
              data: { locked: false, lockRevision: ACTIVE_LOCK_REVISION }
            });
          }

          const rev = Number(raw.lockRevision);
          return res.status(200).json({
            success: true,
            hasSavedState: true,
            hasUnlockKey,
            data: {
              locked: Boolean(raw.locked),
              lockRevision: rev,
              title: clampStr(raw.title, 160),
              message: clampStr(raw.message, 600),
              supportContact: clampStr(raw.supportContact, 200),
              storageUsedLabel: clampStr(raw.storageUsedLabel, 80),
              updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null
            }
          });
        } catch {
          return res.status(200).json({
            success: true,
            hasSavedState: false,
            hasUnlockKey: true,
            data: { locked: false, lockRevision: ACTIVE_LOCK_REVISION }
          });
        }
      }

      // 1. Public single exam lookup (?action=exam&code=GYAN-4031)
      if (queryAction === 'exam') {
        const rawCode = req.query?.code || req.query?.id || '';
        const codeParam = (Array.isArray(rawCode) ? rawCode[0] : String(rawCode)).trim();
        if (!codeParam || codeParam.length > 128) {
          return res.status(400).json({ success: false, error: 'Valid exam code or id required.' });
        }

        const cleanLower = codeParam.toLowerCase();
        const safeId = sanitizeId(codeParam, 'exam');

        // Check if admin token/cookie is present so admin can preview Draft exams too
        const adminCheck = await verifyAdminRequest(req, cfg);

        // Query 1: exact match by code_lower via URLSearchParams (immune to PostgREST or() syntax injection)
        const byCodeParams = new URLSearchParams();
        byCodeParams.set('select', '*');
        byCodeParams.set('code_lower', `eq.${cleanLower}`);
        byCodeParams.set('limit', '1');
        if (!adminCheck.ok) {
          byCodeParams.set('is_public', 'eq.true');
        }

        const byCodeRes = await sbRest(cfg, `portal_exams?${byCodeParams.toString()}`);
        if (!byCodeRes.ok) {
          return res.status(502).json({ success: false, error: 'Database query failed while fetching exam.' });
        }
        let examRows = (await byCodeRes.json()) as Record<string, any>[];

        // Query 2: fallback exact match by sanitized primary id
        if (!Array.isArray(examRows) || examRows.length === 0) {
          const byIdParams = new URLSearchParams();
          byIdParams.set('select', '*');
          byIdParams.set('id', `eq.${safeId}`);
          byIdParams.set('limit', '1');
          if (!adminCheck.ok) {
            byIdParams.set('is_public', 'eq.true');
          }
          const byIdRes = await sbRest(cfg, `portal_exams?${byIdParams.toString()}`);
          if (!byIdRes.ok) {
            return res.status(502).json({ success: false, error: 'Database query failed while fetching exam.' });
          }
          examRows = (await byIdRes.json()) as Record<string, any>[];
        }

        if (!Array.isArray(examRows) || examRows.length === 0) {
          return res.status(404).json({ success: false, error: 'Exam not found.' });
        }

        const examRow = examRows[0];
        const qParams = new URLSearchParams();
        qParams.set('select', '*');
        qParams.set('exam_id', `eq.${examRow.id}`);
        if (!adminCheck.ok) {
          qParams.set('is_public', 'eq.true');
        }
        qParams.set('order', 'order_index.asc');
        qParams.set('limit', '200');

        const qRes = await sbRest(cfg, `portal_exam_questions?${qParams.toString()}`);
        const qRows = qRes.ok ? ((await qRes.json()) as Record<string, any>[]) : [];
        const questions = Array.isArray(qRows) ? qRows.map(rowToQuestion) : [];

        return res.status(200).json({
          success: true,
          data: rowToExam(examRow, questions)
        });
      }

      // 2. Public exams list (?action=public-exams)
      if (queryAction === 'public-exams') {
        const exParams = new URLSearchParams();
        exParams.set('select', '*');
        exParams.set('is_public', 'eq.true');
        exParams.set('order', 'updated_at.desc');
        exParams.set('limit', '100');

        const exRes = await sbRest(cfg, `portal_exams?${exParams.toString()}`);
        if (!exRes.ok) {
          return res.status(502).json({ success: false, error: 'Database query failed while listing exams.' });
        }
        const examRows = (await exRes.json()) as Record<string, any>[];
        if (!Array.isArray(examRows) || examRows.length === 0) {
          return res.status(200).json({ success: true, data: [] });
        }

        const qParams = new URLSearchParams();
        qParams.set('select', '*');
        qParams.set('is_public', 'eq.true');
        qParams.set('order', 'order_index.asc');
        qParams.set('limit', '1000');

        const qRes = await sbRest(cfg, `portal_exam_questions?${qParams.toString()}`);
        const qRows = qRes.ok ? ((await qRes.json()) as Record<string, any>[]) : [];
        const qByExam = new Map<string, any[]>();
        (Array.isArray(qRows) ? qRows : []).forEach(r => {
          const list = qByExam.get(r.exam_id) || [];
          list.push(rowToQuestion(r));
          qByExam.set(r.exam_id, list);
        });

        const exams = examRows.map(r => rowToExam(r, qByExam.get(r.id) || []));
        return res.status(200).json({ success: true, data: exams });
      }

      // 2b. Admin 1 TB Cloud Storage Overview (?action=storage-overview) — ADMIN AUTH REQUIRED
      if (queryAction === 'storage-overview') {
        const authCheck = await verifyAdminRequest(req, cfg);
        if (!authCheck.ok) {
          return res.status(401).json({ success: false, error: authCheck.error });
        }

        const quotaGb = getStorageQuotaGb();
        const quotaBytes = quotaGb * 1024 * 1024 * 1024;
        const bucketName = getAdminVaultBucket();

        const [filesRes, qsRes, planCfgRes] = await Promise.all([
          sbRest(cfg, 'portal_storage_files?select=*&order=created_at.desc&limit=1000').catch(() => null),
          sbRest(cfg, 'portal_exam_questions?select=id,question_image_url&limit=2000').catch(() => null),
          sbRest(cfg, 'portal_cloud_config?select=payload&id=eq.storage_plan_config&limit=1').catch(() => null)
        ]);

        let effectiveQuotaGb = quotaGb;
        let appliedUsedGb = 0;
        let vaultLabel = '';
        let maxFileMb = 500;
        let hasSavedPlanConfig = false;
        let configUpdatedAt: string | null = null;
        if (planCfgRes && planCfgRes.ok) {
          const planRows = (await planCfgRes.json().catch(() => [])) as Array<{ payload?: Record<string, any> }>;
          const savedPlan = Array.isArray(planRows) ? planRows[0]?.payload : null;
          if (savedPlan && typeof savedPlan === 'object') {
            hasSavedPlanConfig = true;
            if (typeof savedPlan.updatedAt === 'string' && savedPlan.updatedAt) {
              configUpdatedAt = savedPlan.updatedAt;
            }
            const q = Number(savedPlan.quotaGb);
            if (Number.isFinite(q) && q >= 1 && q <= 102400) effectiveQuotaGb = Math.round(q);
            const au = Number(savedPlan.appliedUsedGb);
            if (Number.isFinite(au) && au >= 0 && au <= 102400) appliedUsedGb = Math.round(au * 100) / 100;
            if (typeof savedPlan.vaultLabel === 'string') vaultLabel = savedPlan.vaultLabel.slice(0, 60);
            const mf = Number(savedPlan.maxFileMb);
            if (Number.isFinite(mf) && mf >= 5 && mf <= 5120) maxFileMb = Math.round(mf);
          }
        }
        const effectiveQuotaBytes = effectiveQuotaGb * 1024 * 1024 * 1024;

        const tableReady = Boolean(filesRes && filesRes.ok);
        const fileRows = tableReady && filesRes ? ((await filesRes.json()) as Record<string, any>[]) : [];
        const qRows = qsRes && qsRes.ok ? ((await qsRes.json()) as Array<{ id?: string; question_image_url?: string }>) : [];

        const examImages = (Array.isArray(qRows) ? qRows : []).filter(
          r => typeof r?.question_image_url === 'string' && r.question_image_url.trim().length > 0
        );
        let examImagesBytes = 0;
        examImages.forEach(r => {
          const url = String(r.question_image_url || '');
          if (url.startsWith('data:')) {
            examImagesBytes += Math.round((url.length * 3) / 4);
          } else {
            examImagesBytes += 180 * 1024; // Typical compressed CDN question image size
          }
        });

        const files = (Array.isArray(fileRows) ? fileRows : []).map(r => ({
          id: String(r.id || ''),
          name: String(r.name || 'file'),
          folder: String(r.folder || 'General'),
          category: String(r.category || 'Documents'),
          mimeType: String(r.mime_type || 'application/octet-stream'),
          sizeBytes: Math.max(0, Number(r.size_bytes) || 0),
          storageBucket: String(r.storage_bucket || bucketName),
          objectPath: String(r.object_path || ''),
          publicUrl: String(r.public_url || ''),
          uploadedBy: String(r.uploaded_by || ''),
          createdAt: String(r.created_at || new Date().toISOString())
        }));

        const vaultBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
        const usedBytes = vaultBytes + examImagesBytes;

        return res.status(200).json({
          success: true,
          data: {
            quotaGb: effectiveQuotaGb,
            quotaBytes: effectiveQuotaBytes,
            appliedUsedGb,
            vaultLabel,
            maxFileMb,
            hasSavedPlanConfig,
            configUpdatedAt,
            usedBytes,
            vaultBytes,
            examImagesBytes,
            examImagesCount: examImages.length,
            bucketName,
            tableReady,
            files
          }
        });
      }

      // 3. Full Admin State (?action=admin-state) — ADMIN AUTH REQUIRED
      if (queryAction === 'admin-state') {
        const authCheck = await verifyAdminRequest(req, cfg);
        if (!authCheck.ok) {
          return res.status(401).json({ success: false, error: authCheck.error });
        }

        const [foldersRes, examsRes, qsRes, regsRes, attsRes, cfgRes] = await Promise.all([
          sbRest(cfg, 'portal_folders?select=*&order=updated_at.desc&limit=200'),
          sbRest(cfg, 'portal_exams?select=*&order=updated_at.desc&limit=200'),
          sbRest(cfg, 'portal_exam_questions?select=*&order=order_index.asc&limit=2000'),
          sbRest(cfg, 'portal_registrations?select=*&order=submitted_at.desc&limit=500'),
          sbRest(cfg, 'portal_attempts?select=*&order=submitted_at.desc&limit=500'),
          sbRest(cfg, 'portal_cloud_config?select=id,payload&is_public=eq.true&limit=20').catch(() => null)
        ]);

        const folderRows = foldersRes.ok ? ((await foldersRes.json()) as any[]) : [];
        const examRows = examsRes.ok ? ((await examsRes.json()) as any[]) : [];
        const qRows = qsRes.ok ? ((await qsRes.json()) as any[]) : [];
        const regRows = regsRes.ok ? ((await regsRes.json()) as any[]) : [];
        const attRows = attsRes.ok ? ((await attsRes.json()) as any[]) : [];
        const cfgRows = cfgRes && cfgRes.ok ? ((await cfgRes.json()) as Array<{ id: string; payload: any }>) : [];
        const portalConfig: Record<string, any> = {};
        (Array.isArray(cfgRows) ? cfgRows : []).forEach(r => {
          if (r?.id && PUBLIC_CONFIG_KEYS.has(r.id)) {
            portalConfig[r.id] = r.payload;
          }
        });

        const folders = folderRows.map(d => ({
          id: d.id,
          name: d.name,
          description: d.description || '',
          category: d.category || d.target_class || 'JEE Mains',
          targetClass: d.target_class || '11th',
          color: d.color || 'blue',
          examCount: safeInt(d.exam_count, 0, 0, 10000),
          createdAt: d.created_at ? String(d.created_at).split('T')[0] : new Date().toISOString().split('T')[0]
        }));

        const allQuestions: any[] = [];
        const qByExam = new Map<string, any[]>();
        qRows.forEach(r => {
          const mapped = rowToQuestion(r);
          allQuestions.push(mapped);
          const list = qByExam.get(r.exam_id) || [];
          list.push(mapped);
          qByExam.set(r.exam_id, list);
        });

        const exams = examRows.map(r => rowToExam(r, qByExam.get(r.id) || []));

        const registrations = regRows.map(r => ({
          id: r.id,
          name: r.name,
          username: `g_${String(r.phone || '').replace(/\D/g, '')}`,
          password: '',
          email: `${String(r.phone || 'student').replace(/\D/g, '')}@quickjoin.gyansai.in`,
          phone: r.phone || '',
          role: 'student',
          rollNo: r.roll_no || 'GMI-ONLINE',
          targetExam: `${r.target_class || '11th'} IIT-JEE / CET`,
          collegeName: r.college_name || 'Open Candidate',
          batchName: 'Quick Join Candidate',
          assignedExamId: r.exam_id,
          assignedExamTitle: r.exam_title || '',
          joinedDate: r.submitted_at ? String(r.submitted_at).split('T')[0] : new Date().toISOString().split('T')[0]
        }));

        const attempts = attRows.map(a => {
          const submittedAt = a.submitted_at ? String(a.submitted_at) : new Date().toISOString();
          return {
            id: a.id,
            examId: a.exam_id,
            examTitle: a.exam_title,
            examCode: a.exam_code || '',
            studentId: a.student_id || a.id,
            studentName: a.student_name,
            studentRollNo: a.student_roll_no || 'GMI-ONLINE',
            studentEmail: a.student_phone
              ? `${String(a.student_phone).replace(/\D/g, '')}@quickjoin.gyansai.in`
              : 'candidate@gyansai.in',
            studentPhone: a.student_phone || '',
            studentCollege: a.student_college || 'Open Candidate',
            isQuickJoin: true,
            answers: {},
            totalScore: Number(a.total_score) || 0,
            maxScore: Number(a.max_score) || 100,
            percentage: Number(a.percentage) || 0,
            accuracy: Number(a.accuracy) || 0,
            correctCount: safeInt(a.correct_count, 0, 0, 500),
            incorrectCount: safeInt(a.incorrect_count, 0, 0, 500),
            unattemptedCount: safeInt(a.unattempted_count, 0, 0, 500),
            rank: 1,
            totalParticipants: 1,
            startedAt: submittedAt,
            submittedAt,
            timeTakenMinutes: safeInt(a.time_taken_minutes, 1, 0, 1000),
            status: 'Evaluated'
          };
        });

        return res.status(200).json({
          success: true,
          data: {
            folders,
            exams,
            questions: allQuestions,
            registrations,
            attempts,
            settings: portalConfig.portal_settings || undefined,
            catalog: {
              ...(Array.isArray(portalConfig.courses) ? { courses: portalConfig.courses } : {}),
              ...(Array.isArray(portalConfig.test_series) ? { test_series: portalConfig.test_series } : {}),
              ...(Array.isArray(portalConfig.batches) ? { batches: portalConfig.batches } : {}),
              ...(Array.isArray(portalConfig.study_materials) ? { study_materials: portalConfig.study_materials } : {}),
              ...(Array.isArray(portalConfig.notifications) ? { notifications: portalConfig.notifications } : {}),
              ...(Array.isArray(portalConfig.teachers_public) ? { teachers_public: portalConfig.teachers_public } : {})
            }
          }
        });
      }

      return res.status(400).json({ success: false, error: 'Unsupported GET action.' });
    }

    // =========================== POST ROUTES ===========================
    if (req.method === 'POST') {
      const body = parseJsonBody(req.body);
      if (!body || typeof body.action !== 'string') {
        return res.status(400).json({ success: false, error: 'Missing action in request body.' });
      }
      const action = body.action.trim().toLowerCase();

      // ---- PUBLIC STUDENT WRITE: Quick-Join Registration ----
      if (action === 'register') {
        const s = body.student || {};
        const examId = sanitizeId(s.examId, 'exam');
        const phone = clampStr(String(s.phone || '').replace(/\D/g, '') || s.phone, 20);
        const name = clampStr(s.name, 120);
        if (!name || phone.length < 8) {
          return res.status(400).json({ success: false, error: 'Valid student name and mobile number required.' });
        }

        // Verify target exam exists and is public
        const exCheck = await sbRest(cfg, `portal_exams?select=id&id=eq.${encodeURIComponent(examId)}&limit=1`);
        const exRows = exCheck.ok ? ((await exCheck.json()) as any[]) : [];
        if (!exRows.length) {
          return res.status(404).json({ success: false, error: 'Assigned exam not found.' });
        }

        const regId = sanitizeId(`reg-${phone}-${examId}`, 'reg');
        const upsertRes = await sbRest(cfg, 'portal_registrations?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: regId,
            exam_id: examId,
            exam_title: clampStr(s.examTitle, 200),
            name,
            phone,
            target_class: clampStr(s.targetClass, 60) || '11th',
            college_name: clampStr(s.collegeName, 200) || 'Open Candidate',
            roll_no: clampStr(s.rollNo, 60),
            submitted_at: new Date().toISOString()
          }
        });
        if (!upsertRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to save student registration.' });
        }
        return res.status(200).json({ success: true, id: regId });
      }

      // ---- PUBLIC STUDENT WRITE: Submit CBT Attempt ----
      if (action === 'attempt') {
        const a = body.attempt || {};
        const examId = sanitizeId(a.examId, 'exam');
        const attemptId = sanitizeId(a.id, 'att');
        const studentName = clampStr(a.studentName, 120);
        if (!studentName) {
          return res.status(400).json({ success: false, error: 'Valid candidate name required.' });
        }

        const exCheck = await sbRest(cfg, `portal_exams?select=id&id=eq.${encodeURIComponent(examId)}&limit=1`);
        const exRows = exCheck.ok ? ((await exCheck.json()) as any[]) : [];
        if (!exRows.length) {
          return res.status(404).json({ success: false, error: 'Exam not found.' });
        }

        const insertRes = await sbRest(cfg, 'portal_attempts?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: attemptId,
            exam_id: examId,
            exam_title: clampStr(a.examTitle, 200) || 'CBT Examination',
            exam_code: clampStr(a.examCode, 80),
            student_id: clampStr(a.studentId, 128),
            student_name: studentName,
            student_roll_no: clampStr(a.studentRollNo, 60),
            student_phone: clampStr(a.studentPhone, 20),
            student_college: clampStr(a.studentCollege, 200),
            total_score: Number(a.totalScore) || 0,
            max_score: Math.max(0, Number(a.maxScore) || 0),
            percentage: Number(a.percentage) || 0,
            accuracy: Number(a.accuracy) || 0,
            correct_count: safeInt(a.correctCount, 0, 0, 500),
            incorrect_count: safeInt(a.incorrectCount, 0, 0, 500),
            unattempted_count: safeInt(a.unattemptedCount, 0, 0, 500),
            time_taken_minutes: safeInt(a.timeTakenMinutes, 1, 0, 1000),
            status: a.status === 'Submitted' ? 'Submitted' : 'Evaluated',
            submitted_at: new Date().toISOString()
          }
        });
        if (!insertRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to record exam attempt.' });
        }
        return res.status(200).json({ success: true, id: attemptId });
      }

      // ---- PUBLIC UNLOCK ROUTE: Unlock Website Storage Lock via Developer Renewal / API Key ----
      if (action === 'unlock-portal') {
        const rate = checkUnlockRateLimit(req);
        if (!rate.allowed) {
          return res.status(429).json({
            success: false,
            error: `Too many invalid key attempts. Please wait ${rate.retryAfterSec}s before trying again.`
          });
        }

        const submittedKey = typeof body.unlockKey === 'string' ? body.unlockKey.trim() : '';
        if (!submittedKey || submittedKey.length < 4 || submittedKey.length > 160) {
          return res.status(400).json({ success: false, error: 'Please enter a valid renewal unlock key.' });
        }

        const envUnlockKey = getEnv('PORTAL_UNLOCK_KEY');
        let matched = false;

        if (envUnlockKey && timingSafeEqualStrings(submittedKey, envUnlockKey)) {
          matched = true;
        }

        if (!matched) {
          const secRes = await sbRest(cfg, 'portal_cloud_config?select=payload&id=eq.portal_lock_secret&limit=1').catch(() => null);
          if (secRes && secRes.ok) {
            const secRows = (await secRes.json().catch(() => [])) as Array<{ payload?: { unlockKeyHash?: string } }>;
            const storedHash = Array.isArray(secRows) ? secRows[0]?.payload?.unlockKeyHash : '';
            if (typeof storedHash === 'string' && storedHash.startsWith('pbkdf2$')) {
              matched = await verifyPasscodePbkdf2(submittedKey, storedHash);
            }
          }
        }

        if (!matched) {
          matched = await verifySaltedSha256UnlockKey(submittedKey, ACTIVE_RENEWAL_KEY_SHA256_HASH);
        }

        if (!matched) {
          recordFailedUnlockAttempt(req);
          return res.status(401).json({ success: false, error: 'Invalid renewal unlock key. Please verify your key and retry.' });
        }

        // Valid key: unlock portal_lock_state across all devices immediately
        const prevRes = await sbRest(cfg, 'portal_cloud_config?select=payload&id=eq.portal_lock_state&limit=1').catch(() => null);
        const prevRows = prevRes && prevRes.ok ? ((await prevRes.json().catch(() => [])) as Array<{ payload?: any }>) : [];
        const prevState = Array.isArray(prevRows) && prevRows[0]?.payload && typeof prevRows[0].payload === 'object'
          ? prevRows[0].payload
          : {};

        const unlockedState = {
          ...prevState,
          locked: false,
          lockRevision: ACTIVE_LOCK_REVISION,
          updatedAt: new Date().toISOString()
        };

        const upRes = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: 'portal_lock_state',
            is_public: true,
            payload: unlockedState,
            updated_at: unlockedState.updatedAt
          }
        });
        if (!upRes.ok) {
          return res.status(502).json({ success: false, error: 'Key verified, but failed to update cloud lock status. Please retry.' });
        }

        return res.status(200).json({ success: true, state: unlockedState });
      }

      // ---- ADMIN SESSION AUTH ROUTES (No per-device Google login needed!) ----

      // A. Server-verified Admin Password Login -> issues 30-day persistent HttpOnly Cloud Sync session
      if (action === 'admin-password-login') {
        const submitted = typeof body.password === 'string' ? body.password.trim() : '';
        if (!submitted || submitted.length > 128) {
          return res.status(400).json({ success: false, error: 'Please enter the administrator password.' });
        }

        const envPasscode = getEnv('ADMIN_PASSCODE');
        const { tableReady, record } = await getAdminAuthConfig(cfg);
        let valid = false;

        if (envPasscode) {
          valid = timingSafeEqualStrings(submitted, envPasscode);
        } else if (record.passcodeHash) {
          valid = await verifyPasscodePbkdf2(submitted, record.passcodeHash);
        } else {
          return res.status(403).json({
            success: false,
            needsSetup: true,
            tableReady,
            error: tableReady
              ? 'One-time Cloud Sync passcode not set yet. Claim your Cloud Sync passcode once or sign in with Google once.'
              : 'Set ADMIN_PASSCODE in Vercel Environment Variables (or sign in with Google once & share a 1-Click Device Sync Link).'
          });
        }

        if (!valid) {
          return res.status(401).json({ success: false, error: 'Incorrect administrator passcode.' });
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const adminEmail = getExpectedAdminEmail();
        const token = await signServerAdminToken(cfg, {
          kind: 'session',
          sub: 'admin-passcode',
          email: adminEmail,
          ver: record.sessionVersion,
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS
        });
        setAdminSessionCookie(req, res, token);
        return res.status(200).json({
          success: true,
          token,
          email: adminEmail,
          authMethod: 'session'
        });
      }

      // B. One-time First-Run Admin Cloud Passcode Claim (locked permanently once claimed or when ADMIN_PASSCODE env is set)
      if (action === 'claim-admin-passcode') {
        const envPasscode = getEnv('ADMIN_PASSCODE');
        if (envPasscode) {
          return res.status(403).json({ success: false, error: 'Admin passcode is already managed by server configuration.' });
        }
        const { tableReady, record } = await getAdminAuthConfig(cfg);
        if (!tableReady) {
          return res.status(503).json({
            success: false,
            error: 'Run the updated supabase-schema.sql once in Supabase SQL Editor (or set ADMIN_PASSCODE in Vercel) to enable passcode storage.'
          });
        }
        if (record.passcodeHash) {
          return res.status(403).json({ success: false, error: 'Cloud Sync passcode has already been claimed. Sign in with your passcode.' });
        }

        const chosen = typeof body.password === 'string' ? body.password.trim() : '';
        if (chosen.length < 6 || chosen.length > 128) {
          return res.status(400).json({ success: false, error: 'Choose a passcode between 6 and 128 characters.' });
        }

        const passcodeHash = await hashPasscodePbkdf2(chosen);
        const saved = await saveAdminAuthConfig(cfg, {
          passcodeHash,
          sessionVersion: record.sessionVersion || 1
        });
        if (!saved) {
          return res.status(502).json({ success: false, error: 'Failed to save Cloud Sync passcode.' });
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const adminEmail = getExpectedAdminEmail();
        const token = await signServerAdminToken(cfg, {
          kind: 'session',
          sub: 'admin-passcode',
          email: adminEmail,
          ver: record.sessionVersion || 1,
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS
        });
        setAdminSessionCookie(req, res, token);
        return res.status(200).json({
          success: true,
          token,
          email: adminEmail,
          authMethod: 'session'
        });
      }

      // C. Redeem a 1-Click One-Time Device Sync Link (?cloudpair=...) -> connects this device with ZERO login!
      if (action === 'redeem-device-link') {
        const pairToken = typeof body.pairToken === 'string' ? body.pairToken.trim() : '';
        const verified = await verifyServerAdminToken(cfg, pairToken, 'device_pair');
        if (!verified.ok) {
          return res.status(401).json({ success: false, error: verified.error });
        }
        const { record } = await getAdminAuthConfig(cfg);
        if (verified.payload.ver < record.sessionVersion) {
          return res.status(401).json({ success: false, error: 'This device sync link has been revoked. Generate a fresh one.' });
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const token = await signServerAdminToken(cfg, {
          kind: 'session',
          sub: 'paired-device',
          email: verified.payload.email,
          ver: record.sessionVersion,
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS
        });
        setAdminSessionCookie(req, res, token);
        return res.status(200).json({
          success: true,
          token,
          email: verified.payload.email,
          authMethod: 'session'
        });
      }

      // D. Logout (clears persistent HttpOnly session cookie)
      if (action === 'admin-logout') {
        clearAdminSessionCookie(req, res);
        return res.status(200).json({ success: true });
      }

      // ---- ALL REMAINING ACTIONS REQUIRE VERIFIED ADMIN (Google OR Signed Server Session) ----
      const authCheck = await verifyAdminRequest(req, cfg);
      if (!authCheck.ok) {
        return res.status(401).json({ success: false, error: authCheck.error });
      }

      // 0a. Exchange Google Sign-In for a persistent 30-day HttpOnly device session
      if (action === 'exchange-google-session') {
        const { record } = await getAdminAuthConfig(cfg);
        const nowSec = Math.floor(Date.now() / 1000);
        const token = await signServerAdminToken(cfg, {
          kind: 'session',
          sub: authCheck.uid,
          email: authCheck.email,
          ver: record.sessionVersion,
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS
        });
        setAdminSessionCookie(req, res, token);
        return res.status(200).json({
          success: true,
          token,
          email: authCheck.email,
          authMethod: 'session'
        });
      }

      // 0b. Mint a 1-Click Device Sync Link (allows pairing another laptop/mobile with ZERO Google login)
      if (action === 'mint-device-link') {
        const ttlHours = safeInt(body.ttlHours, 24, 1, 72);
        const { record } = await getAdminAuthConfig(cfg);
        const nowSec = Math.floor(Date.now() / 1000);
        const expSec = nowSec + ttlHours * 3600;
        const pairToken = await signServerAdminToken(cfg, {
          kind: 'device_pair',
          sub: authCheck.uid,
          email: authCheck.email,
          ver: record.sessionVersion,
          iat: nowSec,
          exp: expSec
        });
        return res.status(200).json({
          success: true,
          pairToken,
          expiresAt: new Date(expSec * 1000).toISOString()
        });
      }

      // 0c. Update Cloud Sync Admin Passcode (hashed with PBKDF2-SHA256 in Supabase)
      if (action === 'update-admin-passcode') {
        const newPassword = typeof body.password === 'string' ? body.password.trim() : '';
        if (newPassword.length < 6 || newPassword.length > 128) {
          return res.status(400).json({ success: false, error: 'Admin passcode must be 6 to 128 characters.' });
        }
        const { tableReady, record } = await getAdminAuthConfig(cfg);
        if (!tableReady) {
          return res.status(200).json({
            success: true,
            persistedInCloud: false,
            note: 'Run the updated supabase-schema.sql once (or set ADMIN_PASSCODE in Vercel) to sync passcode across devices.'
          });
        }
        const passcodeHash = await hashPasscodePbkdf2(newPassword);
        const saved = await saveAdminAuthConfig(cfg, {
          passcodeHash,
          sessionVersion: record.sessionVersion || 1
        });
        return res.status(200).json({ success: true, persistedInCloud: saved });
      }

      // 0d. Revoke all previously paired devices (bumps sessionVersion & refreshes current device)
      if (action === 'revoke-device-sessions') {
        const { tableReady, record } = await getAdminAuthConfig(cfg);
        const nextVersion = (record.sessionVersion || 1) + 1;
        if (tableReady) {
          await saveAdminAuthConfig(cfg, {
            ...(record.passcodeHash ? { passcodeHash: record.passcodeHash } : {}),
            sessionVersion: nextVersion
          });
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const token = await signServerAdminToken(cfg, {
          kind: 'session',
          sub: authCheck.uid,
          email: authCheck.email,
          ver: nextVersion,
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS
        });
        setAdminSessionCookie(req, res, token);
        return res.status(200).json({
          success: true,
          token,
          sessionVersion: nextVersion,
          revokedAcrossDevices: tableReady
        });
      }

      // 0e. Sync Public Portal Config / Catalog (settings, courses, test_series, batches, study_materials, notifications)
      if (action === 'sync-portal-config') {
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        if (!PUBLIC_CONFIG_KEYS.has(key)) {
          return res.status(400).json({ success: false, error: 'Invalid portal config key.' });
        }
        let payload = body.payload;
        if (key === 'portal_settings' && payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const { adminPassword: _stripPwd, ...safeSettings } = payload as Record<string, any>;
          payload = safeSettings;
        }
        const upRes = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: key,
            is_public: true,
            payload: payload ?? {},
            updated_at: new Date().toISOString()
          }
        });
        if (!upRes.ok) {
          // Non-fatal if user hasn't created portal_cloud_config table yet
          return res.status(200).json({ success: true, persistedInCloud: false });
        }
        return res.status(200).json({ success: true, persistedInCloud: true });
      }

      // 1. Sync Folder
      if (action === 'sync-folder') {
        const f = body.folder || {};
        const folderId = sanitizeId(f.id, 'folder');
        const upRes = await sbRest(cfg, 'portal_folders?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: folderId,
            name: clampStr(f.name, 160) || 'Untitled Folder',
            description: clampStr(f.description, 500),
            category: clampStr(f.category, 60) || 'JEE Mains',
            target_class: clampStr(f.targetClass || f.category, 40) || '11th',
            color: clampStr(f.color, 40) || 'blue',
            exam_count: safeInt(f.examCount, 0, 0, 10000),
            updated_at: new Date().toISOString()
          }
        });
        if (!upRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to sync folder to Supabase.' });
        }
        return res.status(200).json({ success: true, id: folderId });
      }

      // 2. Sync Exam Metadata (and optionally prune orphaned questions)
      if (action === 'sync-exam') {
        const ex = body.exam || {};
        const examId = sanitizeId(ex.id, 'exam');
        const code = clampStr(ex.code || examId, 80) || examId;
        const pos = safeInt(ex.positiveMarks, 4, 0, 100);
        const negRaw = ex.negativeMarks !== undefined ? Number(ex.negativeMarks) : -1;
        const neg = safeInt(negRaw > 0 ? -Math.abs(negRaw) : negRaw, -1, -100, 0);
        const isLive = ex.status === 'Live' || ex.status === 'Active' || ex.status === 'Published';
        const isPublic = isLive ? true : ex.status !== 'Draft' && ex.isPublic !== false;
        const desiredIds: string[] = Array.isArray(body.questionIds)
          ? body.questionIds.map((id: unknown, idx: number) => sanitizeId(id, `q-${idx}`)).slice(0, 200)
          : [];

        const upRes = await sbRest(cfg, 'portal_exams?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: examId,
            code,
            code_lower: code.toLowerCase().trim(),
            title: clampStr(ex.title, 200) || 'Mathematics Examination',
            folder_id: clampStr(ex.folderId, 128),
            folder_name: clampStr(ex.folderName, 160),
            target_class: clampStr(ex.targetClass, 40) || '11th',
            exam_category: clampStr(ex.examCategory, 40) || 'JEE Mains',
            duration_minutes: safeInt(ex.durationMinutes, 60, 1, 600),
            total_marks: safeInt(
              desiredIds.length > 0 ? desiredIds.length * pos : ex.totalMarks || 0,
              0,
              0,
              10000
            ),
            positive_marks: pos,
            negative_marks: neg,
            pass_percentage: safeInt(ex.passPercentage, 35, 0, 100),
            status: ['Live', 'Draft', 'Scheduled', 'Completed', 'Active', 'Published'].includes(ex.status)
              ? ex.status
              : 'Live',
            is_public: isPublic,
            question_ids: desiredIds,
            instructions: Array.isArray(ex.instructions)
              ? ex.instructions.slice(0, 10).map((s: unknown) => clampStr(s, 300))
              : [],
            updated_at: new Date().toISOString()
          }
        });
        if (!upRes.ok) {
          const detail = await upRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `Failed to save exam in Supabase (${upRes.status}). Make sure you ran supabase-schema.sql in Supabase SQL Editor. ${detail.slice(0, 140)}`
          });
        }

        // Remove orphaned questions no longer assigned to this exam
        if (body.pruneOrphans) {
          const existingRes = await sbRest(
            cfg,
            `portal_exam_questions?select=id&exam_id=eq.${encodeURIComponent(examId)}`
          );
          if (existingRes.ok) {
            const rows = (await existingRes.json()) as Array<{ id: string }>;
            const desiredSet = new Set(desiredIds);
            const orphanIds = rows.map(r => r.id).filter(id => !desiredSet.has(id));
            await Promise.allSettled(
              orphanIds.map(oid =>
                sbRest(cfg, `portal_exam_questions?id=eq.${encodeURIComponent(oid)}`, { method: 'DELETE' })
              )
            );
          }
        }

        return res.status(200).json({ success: true, examId });
      }

      // 3. Sync Question Batch (uploads PNG/JPG images to Supabase Storage CDN + upserts rows in PostgreSQL)
      if (action === 'sync-question-batch') {
        const examId = sanitizeId(body.examId, 'exam');
        const isPublic = body.isPublic !== false;
        const examPos = safeInt(body.positiveMarks, 4, 0, 100);
        const examNeg = safeInt(body.negativeMarks, -1, -100, 0);
        const batch = Array.isArray(body.questions) ? body.questions.slice(0, 20) : [];

        if (batch.length === 0) {
          return res.status(200).json({ success: true, syncedCount: 0, failedCount: 0, uploadedImageUrls: {} });
        }

        // If any question in this batch arrives with an empty image (e.g. from a quota-trimmed browser cache),
        // fetch existing cloud image URLs for this exam so we NEVER wipe out an already-uploaded question image.
        const existingImgById = new Map<string, string>();
        const hasMissingImg = batch.some((q: Record<string, any>) => !String(q?.questionImageUrl || q?.imageUrl || '').trim());
        if (hasMissingImg) {
          try {
            const existRes = await sbRest(
              cfg,
              `portal_exam_questions?select=id,question_image_url&exam_id=eq.${encodeURIComponent(examId)}&limit=300`
            );
            if (existRes.ok) {
              const rows = (await existRes.json()) as Array<{ id?: string; question_image_url?: string }>;
              rows.forEach(r => {
                if (r?.id && r?.question_image_url && String(r.question_image_url).trim()) {
                  existingImgById.set(r.id, String(r.question_image_url).trim());
                }
              });
            }
          } catch {
            // Non-fatal fallback
          }
        }

        const preparedRows: Record<string, any>[] = [];
        const uploadedImageUrls: Record<string, string> = {};
        let failedCount = 0;

        await Promise.all(
          batch.map(async (q: Record<string, any>) => {
            try {
              const qId = sanitizeId(q.id, 'q');
              const rawImg = String(q.questionImageUrl || q.imageUrl || '').trim();
              let uploadedUrl = rawImg
                ? await uploadImageDataUrlToStorage(cfg, examId, qId, rawImg)
                : '';

              if (!uploadedUrl && existingImgById.has(qId)) {
                uploadedUrl = existingImgById.get(qId)!;
              }
              if (uploadedUrl && uploadedUrl.startsWith('http')) {
                uploadedImageUrls[qId] = uploadedUrl;
              }

              const qPos = safeInt(q.marks ?? q.marksPositive ?? examPos, examPos, 0, 100);
              const qNegRaw =
                q.negativeMarks !== undefined
                  ? Number(q.negativeMarks)
                  : q.marksNegative !== undefined
                  ? Number(q.marksNegative)
                  : examNeg;
              const qNeg = safeInt(qNegRaw > 0 ? -Math.abs(qNegRaw) : qNegRaw, examNeg, -100, 0);

              const safeOptions = Array.isArray(q.options)
                ? q.options.slice(0, 6).map((opt: any, idx: number) => ({
                    id: clampStr(opt?.id || `opt-${idx + 1}`, 40) || `opt-${idx + 1}`,
                    label: clampStr(opt?.label || String.fromCharCode(65 + idx), 20) || String.fromCharCode(65 + idx),
                    text: clampStr(opt?.text || '', 500)
                  }))
                : [];

              const rawText = clampStr(q.questionText || '', 4000);
              const cleanQuestionText =
                uploadedUrl && /^Question\s+\d+$/i.test(rawText.trim()) ? '' : rawText;

              preparedRows.push({
                id: qId,
                exam_id: examId,
                order_index: safeInt(q.orderIndex, 0, 0, 500),
                code: clampStr(q.code || qId, 80) || qId,
                subject: clampStr(q.subject || 'Mathematics', 80) || 'Mathematics',
                chapter: clampStr(q.chapter || q.topic || 'General', 160),
                topic: clampStr(q.topic || q.chapter || 'General', 160),
                type: ['single_choice', 'multiple_choice', 'numerical', 'integer'].includes(q.type)
                  ? q.type
                  : 'single_choice',
                question_type: uploadedUrl ? 'image' : (q.questionType === 'image' ? 'image' : 'text'),
                difficulty: clampStr(q.difficulty || 'Moderate', 40),
                target_class: clampStr(q.targetClass || '11th', 40),
                folder_id: clampStr(q.folderId, 128),
                folder_name: clampStr(q.folderName, 160),
                tag: clampStr(q.tag, 40),
                question_text: cleanQuestionText,
                question_image_url: uploadedUrl,
                question_image_path: clampStr(q.questionImagePath, 300),
                formula_note: clampStr(q.formulaNote, 1000),
                options: safeOptions,
                correct_answer: clampStr(q.correctAnswer || 'A', 64) || 'A',
                marks: qPos,
                negative_marks: qNeg,
                explanation: clampStr(q.explanation, 3000),
                is_public: isPublic
              });
            } catch {
              failedCount++;
            }
          })
        );

        if (preparedRows.length > 0) {
          const upRes = await sbRest(cfg, 'portal_exam_questions?on_conflict=id', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=minimal',
            body: preparedRows
          });
          if (!upRes.ok) {
            const detail = await upRes.text().catch(() => '');
            return res.status(502).json({
              success: false,
              error: `Failed to save questions batch (${upRes.status}): ${detail.slice(0, 140)}`
            });
          }
        }

        return res.status(200).json({
          success: true,
          syncedCount: preparedRows.length,
          failedCount,
          uploadedImageUrls
        });
      }

      // 4. Delete Exam (cascades to portal_exam_questions)
      if (action === 'delete-exam') {
        const examId = sanitizeId(body.examId, 'exam');
        await sbRest(cfg, `portal_exams?id=eq.${encodeURIComponent(examId)}`, { method: 'DELETE' });
        return res.status(200).json({ success: true });
      }

      // 5. Delete Folder
      if (action === 'delete-folder') {
        const folderId = sanitizeId(body.folderId, 'folder');
        await sbRest(cfg, `portal_folders?id=eq.${encodeURIComponent(folderId)}`, { method: 'DELETE' });
        return res.status(200).json({ success: true });
      }

      // 6. Delete Attempt
      if (action === 'delete-attempt') {
        const attemptId = sanitizeId(body.attemptId, 'att');
        await sbRest(cfg, `portal_attempts?id=eq.${encodeURIComponent(attemptId)}`, { method: 'DELETE' });
        return res.status(200).json({ success: true });
      }

      // 7. Admin 1 TB Storage — Create Signed Direct Upload URL (supports large PDFs, Videos, ZIPs directly to bucket)
      if (action === 'storage-sign-upload') {
        const parsedName = sanitizeVaultFileName(body.fileName);
        if (!parsedName) {
          return res.status(400).json({ success: false, error: 'Unsupported or unsafe file name/extension.' });
        }
        const mimeType = clampStr(body.mimeType, 120).toLowerCase() || 'application/octet-stream';
        if (!SAFE_VAULT_MIME_TYPES.has(mimeType)) {
          return res.status(400).json({
            success: false,
            error: `File type "${mimeType}" is not allowed in the storage vault. Upload PDF, images, Office docs, CSV/TXT, ZIP, MP4/WEBM, or MP3/WAV.`
          });
        }
        const sizeBytes = Number(body.sizeBytes);
        if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_VAULT_DIRECT_FILE_BYTES) {
          return res.status(400).json({
            success: false,
            error: 'File size must be between 1 byte and 500 MB per file.'
          });
        }

        const folder = sanitizeVaultFolder(body.folder);
        const folderSlug = sanitizeId(folder.toLowerCase(), 'general');
        const bucketName = getAdminVaultBucket();
        const fileId = `vault-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const objectPath = `vault/${folderSlug}/${fileId}-${parsedName.safeKeyName}`;

        const signRes = await sbStorageFetch(
          cfg,
          `object/upload/sign/${encodeURIComponent(bucketName)}/${objectPath}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
          }
        );

        if (!signRes.ok) {
          const errText = await signRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `Storage bucket "${bucketName}" could not issue a signed upload URL (${signRes.status}). Re-run supabase-schema.sql in Supabase SQL Editor. ${errText.slice(0, 120)}`
          });
        }

        const signJson = (await signRes.json()) as { url?: string; signedURL?: string; token?: string };
        const relativeSignedUrl = signJson.url || signJson.signedURL || '';
        if (!relativeSignedUrl) {
          return res.status(502).json({ success: false, error: 'Storage returned an empty upload URL.' });
        }

        const signedUploadUrl = relativeSignedUrl.startsWith('http')
          ? relativeSignedUrl
          : `${cfg.url}/storage/v1${relativeSignedUrl.startsWith('/') ? '' : '/'}${relativeSignedUrl}`;
        const publicUrl = `${cfg.url}/storage/v1/object/public/${bucketName}/${objectPath}`;

        return res.status(200).json({
          success: true,
          fileId,
          bucketName,
          folder,
          displayName: parsedName.displayName,
          category: inferVaultCategory(mimeType, parsedName.ext),
          mimeType,
          objectPath,
          signedUploadUrl,
          token: signJson.token || '',
          publicUrl
        });
      }

      // 8. Admin 1 TB Storage — Register Uploaded File Metadata in PostgreSQL
      if (action === 'storage-register-file') {
        const fileId = sanitizeId(body.fileId, 'vault');
        const parsedName = sanitizeVaultFileName(body.fileName);
        if (!parsedName) {
          return res.status(400).json({ success: false, error: 'Invalid file name.' });
        }
        const mimeType = clampStr(body.mimeType, 120).toLowerCase();
        if (!SAFE_VAULT_MIME_TYPES.has(mimeType)) {
          return res.status(400).json({ success: false, error: 'Unsupported MIME type.' });
        }
        const sizeBytes = Math.max(1, Math.min(MAX_VAULT_DIRECT_FILE_BYTES, Math.round(Number(body.sizeBytes) || 0)));
        const folder = sanitizeVaultFolder(body.folder);
        const bucketName = getAdminVaultBucket();
        const objectPath = clampStr(body.objectPath, 300).replace(/^\/+/, '');
        if (!objectPath.startsWith('vault/') || objectPath.includes('..') || /[^a-zA-Z0-9/._-]/.test(objectPath)) {
          return res.status(400).json({ success: false, error: 'Invalid storage object path.' });
        }
        const publicUrl = `${cfg.url}/storage/v1/object/public/${bucketName}/${objectPath}`;
        const row = {
          id: fileId,
          name: parsedName.displayName,
          folder,
          category: inferVaultCategory(mimeType, parsedName.ext),
          mime_type: mimeType,
          size_bytes: sizeBytes,
          storage_bucket: bucketName,
          object_path: objectPath,
          public_url: publicUrl,
          uploaded_by: authCheck.email,
          created_at: new Date().toISOString()
        };

        const insRes = await sbRest(cfg, 'portal_storage_files?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: row
        });
        if (!insRes.ok) {
          const detail = await insRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `File uploaded, but metadata table needs supabase-schema.sql (${insRes.status}): ${detail.slice(0, 120)}`
          });
        }

        return res.status(200).json({
          success: true,
          file: {
            id: row.id,
            name: row.name,
            folder: row.folder,
            category: row.category,
            mimeType: row.mime_type,
            sizeBytes: row.size_bytes,
            storageBucket: row.storage_bucket,
            objectPath: row.object_path,
            publicUrl: row.public_url,
            uploadedBy: row.uploaded_by,
            createdAt: row.created_at
          }
        });
      }

      // 9. Admin 1 TB Storage — Direct Inline Upload Fallback (for small files <= 3 MB)
      if (action === 'storage-upload-small') {
        const parsedName = sanitizeVaultFileName(body.fileName);
        if (!parsedName) {
          return res.status(400).json({ success: false, error: 'Unsupported or unsafe file name/extension.' });
        }
        const mimeType = clampStr(body.mimeType, 120).toLowerCase();
        if (!SAFE_VAULT_MIME_TYPES.has(mimeType)) {
          return res.status(400).json({ success: false, error: 'File type is not allowed in the storage vault.' });
        }
        const base64Data = String(body.base64Data || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
        if (!base64Data) {
          return res.status(400).json({ success: false, error: 'File content is empty.' });
        }
        const bytes = base64ToUint8Array(base64Data);
        if (bytes.length === 0 || bytes.length > MAX_VAULT_INLINE_BYTES) {
          return res.status(400).json({ success: false, error: 'Direct fallback upload supports up to 3 MB.' });
        }

        const folder = sanitizeVaultFolder(body.folder);
        const folderSlug = sanitizeId(folder.toLowerCase(), 'general');
        const bucketName = getAdminVaultBucket();
        const fileId = `vault-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const objectPath = `vault/${folderSlug}/${fileId}-${parsedName.safeKeyName}`;

        const upRes = await sbStorageFetch(
          cfg,
          `object/${encodeURIComponent(bucketName)}/${objectPath}`,
          {
            method: 'POST',
            headers: { 'Content-Type': mimeType, 'x-upsert': 'true' },
            body: bytes
          }
        );
        if (!upRes.ok) {
          const detail = await upRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `Storage upload failed (${upRes.status}). Re-run supabase-schema.sql to create bucket "${bucketName}". ${detail.slice(0, 120)}`
          });
        }

        const publicUrl = `${cfg.url}/storage/v1/object/public/${bucketName}/${objectPath}`;
        const row = {
          id: fileId,
          name: parsedName.displayName,
          folder,
          category: inferVaultCategory(mimeType, parsedName.ext),
          mime_type: mimeType,
          size_bytes: bytes.length,
          storage_bucket: bucketName,
          object_path: objectPath,
          public_url: publicUrl,
          uploaded_by: authCheck.email,
          created_at: new Date().toISOString()
        };

        await sbRest(cfg, 'portal_storage_files?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: row
        }).catch(() => null);

        return res.status(200).json({
          success: true,
          file: {
            id: row.id,
            name: row.name,
            folder: row.folder,
            category: row.category,
            mimeType: row.mime_type,
            sizeBytes: row.size_bytes,
            storageBucket: row.storage_bucket,
            objectPath: row.object_path,
            publicUrl: row.public_url,
            uploadedBy: row.uploaded_by,
            createdAt: row.created_at
          }
        });
      }

      // 10. Admin 1 TB Storage — Delete File from Bucket & Metadata Table
      if (action === 'storage-delete') {
        const fileId = sanitizeId(body.fileId, 'vault');
        const lookupRes = await sbRest(
          cfg,
          `portal_storage_files?select=id,storage_bucket,object_path&id=eq.${encodeURIComponent(fileId)}&limit=1`
        );
        if (lookupRes.ok) {
          const rows = (await lookupRes.json()) as Array<{ storage_bucket?: string; object_path?: string }>;
          const found = Array.isArray(rows) ? rows[0] : null;
          if (found?.object_path && found.object_path.startsWith('vault/') && !found.object_path.includes('..')) {
            const targetBucket = found.storage_bucket || getAdminVaultBucket();
            await sbStorageFetch(
              cfg,
              `object/${encodeURIComponent(targetBucket)}/${found.object_path}`,
              { method: 'DELETE' }
            ).catch(() => null);
          }
        }
        await sbRest(cfg, `portal_storage_files?id=eq.${encodeURIComponent(fileId)}`, { method: 'DELETE' });
        return res.status(200).json({ success: true });
      }

      // 11. Admin Storage — Update Storage Quota / Applied Fill Storage Configuration
      if (action === 'storage-update-config') {
        const quotaGb = safeInt(body.quotaGb, DEFAULT_STORAGE_QUOTA_GB, 1, 102400);
        const rawApplied = Number(body.appliedUsedGb);
        const appliedUsedGb = Number.isFinite(rawApplied)
          ? Math.max(0, Math.min(quotaGb, Math.round(rawApplied * 100) / 100))
          : 0;
        const maxFileMb = safeInt(body.maxFileMb, 500, 5, 5120);
        const vaultLabel = clampStr(body.vaultLabel, 60).trim();
        const payload = {
          quotaGb,
          appliedUsedGb,
          maxFileMb,
          vaultLabel,
          updatedBy: authCheck.email,
          updatedAt: new Date().toISOString()
        };

        const upRes = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: 'storage_plan_config',
            is_public: false,
            payload,
            updated_at: new Date().toISOString()
          }
        });
        if (!upRes.ok) {
          const detail = await upRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `Could not persist storage config in cloud (${upRes.status}): ${detail.slice(0, 120)}`
          });
        }
        return res.status(200).json({ success: true, config: payload });
      }

      // 12. Admin Storage — Rename or Move Vault File Metadata
      if (action === 'storage-rename-file') {
        const fileId = sanitizeId(body.fileId, 'vault');
        const parsedName = sanitizeVaultFileName(body.fileName);
        if (!parsedName) {
          return res.status(400).json({ success: false, error: 'Invalid or unsafe file name.' });
        }
        const folder = sanitizeVaultFolder(body.folder);
        const patchRes = await sbRest(
          cfg,
          `portal_storage_files?id=eq.${encodeURIComponent(fileId)}`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              name: parsedName.displayName,
              folder
            }
          }
        );
        if (!patchRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to update file metadata.' });
        }
        return res.status(200).json({ success: true, name: parsedName.displayName, folder });
      }

      // 13. Admin Hidden Website Storage Lock & Renewal Key Control
      if (action === 'set-portal-lock') {
        const locked = Boolean(body.locked);
        const title =
          clampStr(body.title, 160).trim() || 'Storage Limit Reached — Renewal Required';
        const message =
          clampStr(body.message, 600).trim() ||
          'Your allocated cloud storage plan has reached 100% capacity. Portal access, online exams, and admin services are temporarily paused until your storage plan is renewed.';
        const supportContact = clampStr(body.supportContact, 200).trim();
        const storageUsedLabel = clampStr(body.storageUsedLabel, 80).trim() || '1 TB of 1 TB Used (100% Full)';
        const rawNewKey = typeof body.unlockKey === 'string' ? body.unlockKey.trim() : '';

        if (rawNewKey && (rawNewKey.length < 6 || rawNewKey.length > 160)) {
          return res.status(400).json({
            success: false,
            error: 'Renewal unlock key must be between 6 and 160 characters.'
          });
        }

        const nowIso = new Date().toISOString();
        let hasKeyInCloud = Boolean(getEnv('PORTAL_UNLOCK_KEY'));

        if (rawNewKey) {
          const unlockKeyHash = await hashPasscodePbkdf2(rawNewKey);
          const secUp = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=minimal',
            body: {
              id: 'portal_lock_secret',
              is_public: false,
              payload: {
                unlockKeyHash,
                updatedBy: authCheck.email,
                updatedAt: nowIso
              },
              updated_at: nowIso
            }
          });
          if (!secUp.ok) {
            return res.status(502).json({
              success: false,
              error: 'Failed to store renewal unlock key securely in cloud.'
            });
          }
          hasKeyInCloud = true;
        } else if (!hasKeyInCloud) {
          const existingSec = await sbRest(cfg, 'portal_cloud_config?select=id&id=eq.portal_lock_secret&limit=1').catch(() => null);
          const secRows = existingSec && existingSec.ok ? ((await existingSec.json().catch(() => [])) as any[]) : [];
          hasKeyInCloud = Array.isArray(secRows) && secRows.length > 0;
        }

        if (locked && !hasKeyInCloud) {
          return res.status(400).json({
            success: false,
            error: 'Please set a Renewal Unlock Key before locking the website so it can be unlocked later.'
          });
        }

        const statePayload = {
          locked,
          lockRevision: ACTIVE_LOCK_REVISION,
          title,
          message,
          supportContact,
          storageUsedLabel,
          updatedBy: authCheck.email,
          updatedAt: nowIso
        };

        const upRes = await sbRest(cfg, 'portal_cloud_config?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            id: 'portal_lock_state',
            is_public: true,
            payload: statePayload,
            updated_at: nowIso
          }
        });
        if (!upRes.ok) {
          const detail = await upRes.text().catch(() => '');
          return res.status(502).json({
            success: false,
            error: `Could not update website lock status in cloud (${upRes.status}): ${detail.slice(0, 120)}`
          });
        }

        return res.status(200).json({
          success: true,
          hasUnlockKey: hasKeyInCloud,
          state: {
            locked: statePayload.locked,
            lockRevision: statePayload.lockRevision,
            title: statePayload.title,
            message: statePayload.message,
            supportContact: statePayload.supportContact,
            storageUsedLabel: statePayload.storageUsedLabel,
            updatedAt: statePayload.updatedAt
          }
        });
      }

      return res.status(400).json({ success: false, error: 'Unsupported POST action.' });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed.' });
  } catch (err: any) {
    console.error('[cloud-sync API error]:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Cloud database request failed. Please retry.' });
  }
}
