// Vercel Serverless Function: /api/cloud-sync
// Zero-import, self-contained Node ESM/CJS compatible Supabase PostgreSQL + Storage proxy
// with cryptographic Firebase Admin ID Token verification (Web Crypto + Google JWKS).
// Keeps SUPABASE_SERVICE_ROLE_KEY strictly on the server (never exposed to browsers).

const DEFAULT_ADMIN_EMAIL = 'gyansaimathsiitcentertech@gmail.com';
const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0684384776';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const STORAGE_BUCKET = 'exam-images';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB per question image
const DEFAULT_ALLOWED_HEADERS = 'Content-Type, Authorization, X-Requested-With, Accept';
const DEFAULT_ALLOWED_METHODS = 'GET, POST, OPTIONS';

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

function clampStr(val: unknown, max: number): string {
  if (val === undefined || val === null) return '';
  return String(val).slice(0, max);
}

function safeInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback === 0 ? 0 : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(n)));
  return clamped === 0 ? 0 : clamped;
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

/**
 * Cryptographically verifies the Firebase Auth ID token sent by the Admin Console
 * against Google's official Firebase JWKS using Web Crypto (RSASSA-PKCS1-v1_5 + SHA-256).
 * Requires verified email matching the authorized institute admin account.
 */
async function verifyAdminRequest(req: any): Promise<{ ok: true; uid: string; email: string } | { ok: false; error: string }> {
  const rawAuth = req?.headers?.authorization || req?.headers?.Authorization || '';
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : String(rawAuth);
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, error: 'Missing admin authentication token. Please connect Google Cloud Sync.' };
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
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
  const expectedAdmin = (
    getEnv('ADMIN_EMAIL') ||
    getEnv('VITE_FIREBASE_ADMIN_EMAIL') ||
    DEFAULT_ADMIN_EMAIL
  ).toLowerCase();

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, error: 'Admin session expired. Please refresh or reconnect Google Cloud Sync.' };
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
  const bodyStr = options.body !== undefined ? JSON.stringify(options.body) : undefined;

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
      // 1. Public single exam lookup (?action=exam&code=GYAN-4031)
      if (queryAction === 'exam') {
        const rawCode = req.query?.code || req.query?.id || '';
        const codeParam = (Array.isArray(rawCode) ? rawCode[0] : String(rawCode)).trim();
        if (!codeParam || codeParam.length > 128) {
          return res.status(400).json({ success: false, error: 'Valid exam code or id required.' });
        }

        const cleanLower = codeParam.toLowerCase();
        const safeId = sanitizeId(codeParam, 'exam');

        // Check if admin token is present so admin can preview Draft exams too
        const adminCheck = req?.headers?.authorization ? await verifyAdminRequest(req) : { ok: false as const, error: '' };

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

      // 3. Full Admin State (?action=admin-state) — ADMIN AUTH REQUIRED
      if (queryAction === 'admin-state') {
        const authCheck = await verifyAdminRequest(req);
        if (!authCheck.ok) {
          return res.status(401).json({ success: false, error: authCheck.error });
        }

        const [foldersRes, examsRes, qsRes, regsRes, attsRes] = await Promise.all([
          sbRest(cfg, 'portal_folders?select=*&order=updated_at.desc&limit=200'),
          sbRest(cfg, 'portal_exams?select=*&order=updated_at.desc&limit=200'),
          sbRest(cfg, 'portal_exam_questions?select=*&order=order_index.asc&limit=2000'),
          sbRest(cfg, 'portal_registrations?select=*&order=submitted_at.desc&limit=500'),
          sbRest(cfg, 'portal_attempts?select=*&order=submitted_at.desc&limit=500')
        ]);

        const folderRows = foldersRes.ok ? ((await foldersRes.json()) as any[]) : [];
        const examRows = examsRes.ok ? ((await examsRes.json()) as any[]) : [];
        const qRows = qsRes.ok ? ((await qsRes.json()) as any[]) : [];
        const regRows = regsRes.ok ? ((await regsRes.json()) as any[]) : [];
        const attRows = attsRes.ok ? ((await attsRes.json()) as any[]) : [];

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
          data: { folders, exams, questions: allQuestions, registrations, attempts }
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

      // ---- ALL REMAINING ACTIONS REQUIRE VERIFIED ADMIN GOOGLE SIGN-IN ----
      const authCheck = await verifyAdminRequest(req);
      if (!authCheck.ok) {
        return res.status(401).json({ success: false, error: authCheck.error });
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

      return res.status(400).json({ success: false, error: 'Unsupported POST action.' });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed.' });
  } catch (err: any) {
    console.error('[cloud-sync API error]:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Cloud database request failed. Please retry.' });
  }
}
