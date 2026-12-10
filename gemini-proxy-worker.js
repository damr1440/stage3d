/** Stage3D shared Gemini proxy.
 * Module Worker + SQLite-backed Durable Object (see wrangler.jsonc).
 * No prompts, images, keys, responses or raw addresses are stored or logged.
 * This is a public, bounded service: CORS is NOT authentication. */
export const QUOTA_OBJECT_NAME = 'stage3d-shared-quota-v1';
export const SHARED_MODEL = 'gemini-3.5-flash-lite';
export const LIMITS = Object.freeze({
  BODY_BYTES: 1536 * 1024, TEXT_BYTES: 32 * 1024, IMAGE_BYTES: 512 * 1024,
  IMAGE_COUNT: 2, IMAGE_DIMENSION: 1024, RESPONSE_BYTES: 256 * 1024,
  OUTPUT_TOKENS: 4096, LEASE_MS: 60_000
});
const CLIENT_MODEL_LABELS = new Set(['gemini-flash-lite-latest', 'gemini-3.5-flash',
  'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest']);
const DAY_MS = 86_400_000;
const encoder = new TextEncoder();
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' };
class ProxyError extends Error {
  constructor(status, code, message, retryAfterSeconds) {
    super(message);
    Object.assign(this, { status, code, retryAfterSeconds });
  }
}
const unavailable = () => new ProxyError(503, 'SERVICE_UNAVAILABLE',
  'Shared AI is temporarily unavailable. Local studio tools remain available.', 30);
function invalid(message = 'Request does not match the supported studio format.') {
  return new ProxyError(400, 'INVALID_REQUEST', message);
}
function intEnv(env, key, fallback, max = 1_000_000_000) {
  if (env[key] === undefined) return fallback;
  const value = String(env[key]);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) throw unavailable();
  return Number(value);
}
export function quotaPolicy(env) {
  return {
    ipMinute: intEnv(env, 'IP_PER_MINUTE', 8), ipDay: intEnv(env, 'IP_PER_DAY', 80),
    globalMinute: intEnv(env, 'GLOBAL_PER_MINUTE', 40), globalDay: intEnv(env, 'GLOBAL_PER_DAY', 500),
    globalMonth: intEnv(env, 'GLOBAL_PER_MONTH', 5000), unitsDay: intEnv(env, 'GLOBAL_UNITS_PER_DAY', 2_000_000),
    unitsMonth: intEnv(env, 'GLOBAL_UNITS_PER_MONTH', 20_000_000),
    concurrency: intEnv(env, 'MAX_CONCURRENT', 4, 32), ipConcurrency: intEnv(env, 'IP_MAX_CONCURRENT', 1, 8)
  };
}
function allowedOrigins(env) {
  const values = String(env.ALLOWED_ORIGINS ?? 'https://damr1440.github.io').split(',').map(s => s.trim());
  if (!values.length || values.some(value => {
    try {
      const url = new URL(value);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      return url.origin !== value || url.username || url.password ||
        (url.protocol !== 'https:' && !(local && url.protocol === 'http:'));
    } catch { return true; }
  })) throw unavailable();
  return new Set(values);
}
function headersFor(origin, allowed) {
  const headers = { ...jsonHeaders,
    'Cache-Control': 'no-store, private, max-age=0', 'CDN-Cache-Control': 'no-store',
    'Cloudflare-CDN-Cache-Control': 'no-store', 'Pragma': 'no-cache', 'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
  };
  if (allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Expose-Headers'] = 'Retry-After, X-Stage3D-Model';
  }
  return headers;
}
function errorResponse(error, headers = jsonHeaders) {
  const safe = error instanceof ProxyError ? error : unavailable();
  const retry = safe.retryAfterSeconds;
  return new Response(JSON.stringify({ error: { code: safe.code, message: safe.message, fallback: 'local',
    ...(retry ? { retryAfterSeconds: retry } : {}) } }), { status: safe.status, headers: {
    ...headers, ...(retry ? { 'Retry-After': String(retry) } : {}),
    ...(safe.status === 405 ? { Allow: 'POST, OPTIONS' } : {})
  } });
}
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function onlyKeys(value, keys) {
  if (!isObject(value) || Object.keys(value).some(key => !keys.includes(key))) throw invalid();
}
function cancelBody(body) {
  try { void body?.cancel().catch(() => {}); } catch { /* No content is logged. */ }
}
// Limits actual streamed bytes, not just client-controlled Content-Length.
async function readJsonBounded(message, maxBytes, deadline, timeoutError, largeError, malformedError = invalid()) {
  // Fetch may transparently decompress a provider response while preserving the
  // compressed wire length. Only compare declared and decoded lengths for identity.
  const encoding = message.headers.get('Content-Encoding');
  const rawLength = encoding && encoding.toLowerCase() !== 'identity' ? null : message.headers.get('Content-Length');
  if (rawLength !== null && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(Number(rawLength)))) {
    cancelBody(message.body); throw malformedError;
  }
  if (rawLength !== null && Number(rawLength) > maxBytes) { cancelBody(message.body); throw largeError; }
  if (!message.body) throw malformedError;
  const reader = message.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  try {
    while (true) {
      let timer;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw timeoutError;
      let chunk;
      try {
        chunk = await Promise.race([reader.read(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(timeoutError), remaining);
        })]);
      } finally { clearTimeout(timer); }
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) throw largeError;
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    if (rawLength !== null && Number(rawLength) !== size) throw malformedError;
    return JSON.parse(text);
  } catch (error) {
    try { void reader.cancel().catch(() => {}); } catch { /* No logging. */ }
    if (error instanceof ProxyError) throw error;
    throw malformedError;
  } finally { try { reader.releaseLock(); } catch { /* Cancellation can finish asynchronously. */ } }
}
function imageDimensions(bytes, mime) {
  if (mime === 'image/png') {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < 33 || signature.some((v, i) => bytes[i] !== v) ||
        bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13 ||
        String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') throw invalid('Invalid image header.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (bytes.length < 12 || bytes[0] !== 255 || bytes[1] !== 216 ||
      bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) throw invalid('Invalid image header.');
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset++] !== 255) throw invalid('Invalid image header.');
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 218 || marker === 217) break;
    if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) throw invalid('Invalid image header.');
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
      if (length < 8) throw invalid('Invalid image header.');
      return [(bytes[offset + 5] << 8) | bytes[offset + 6], (bytes[offset + 3] << 8) | bytes[offset + 4]];
    }
    offset += length;
  }
  throw invalid('Invalid image header.');
}
function validateImage(part) {
  const snake = Object.hasOwn(part, 'inline_data');
  const image = snake ? part.inline_data : part.inlineData;
  onlyKeys(image, snake ? ['mime_type', 'data'] : ['mimeType', 'data']);
  const mime = snake ? image.mime_type : image.mimeType;
  if (!['image/jpeg', 'image/png'].includes(mime) || typeof image.data !== 'string') throw invalid('Only JPEG and PNG studio frames are supported.');
  const b64 = image.data;
  if (b64.length > Math.ceil(LIMITS.IMAGE_BYTES / 3) * 4) throw new ProxyError(413, 'IMAGE_TOO_LARGE', 'Resize the studio frame before using shared AI.');
  if (!b64.length || b64.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) throw invalid('Invalid base64 image.');
  let decoded;
  try { decoded = atob(b64); } catch { throw invalid('Invalid base64 image.'); }
  if (decoded.length > LIMITS.IMAGE_BYTES) throw new ProxyError(413, 'IMAGE_TOO_LARGE', 'Resize the studio frame before using shared AI.');
  // Avoid Uint8Array.from's per-byte callback overhead on the Workers Free CPU budget.
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  const [width, height] = imageDimensions(bytes, mime);
  if (!width || !height || width > LIMITS.IMAGE_DIMENSION || height > LIMITS.IMAGE_DIMENSION) throw invalid('Studio frame dimensions must be at most 1024 by 1024.');
  // Header/size validation only; this is not an image decoder or metadata sanitizer.
  return { inlineData: { mimeType: mime, data: b64 } };
}
export function validatePayload(payload) {
  onlyKeys(payload, ['model', 'contents', 'generationConfig']);
  if (payload.model !== undefined && (typeof payload.model !== 'string' || !CLIENT_MODEL_LABELS.has(payload.model))) throw invalid('Unsupported studio model label.');
  if (!Array.isArray(payload.contents) || payload.contents.length !== 1) throw invalid();
  const content = payload.contents[0];
  onlyKeys(content, ['role', 'parts']);
  if (content.role !== undefined && content.role !== 'user') throw invalid();
  if (!Array.isArray(content.parts) || content.parts.length < 1 || content.parts.length > 6) throw invalid();
  let textBytes = 0, imageCount = 0, hasText = false;
  const parts = content.parts.map(part => {
    onlyKeys(part, ['text', 'inline_data', 'inlineData']);
    if (Object.keys(part).length !== 1) throw invalid();
    if (Object.hasOwn(part, 'text')) {
      if (typeof part.text !== 'string' || !part.text.trim()) throw invalid();
      textBytes += encoder.encode(part.text).byteLength;
      if (textBytes > LIMITS.TEXT_BYTES) throw new ProxyError(413, 'TEXT_TOO_LARGE', 'The studio instruction is too long.');
      hasText = true;
      return { text: part.text };
    }
    if (++imageCount > LIMITS.IMAGE_COUNT) throw invalid('At most two studio frames are supported.');
    return validateImage(part);
  });
  if (!hasText) throw invalid('A studio instruction is required.');
  const config = payload.generationConfig === undefined ? {} : payload.generationConfig;
  onlyKeys(config, ['temperature', 'responseMimeType', 'maxOutputTokens', 'candidateCount']);
  if (config.temperature !== undefined && (typeof config.temperature !== 'number' || !Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 1)) throw invalid();
  if (config.responseMimeType !== undefined && !['application/json', 'text/plain'].includes(config.responseMimeType)) throw invalid();
  if (config.candidateCount !== undefined && config.candidateCount !== 1) throw invalid();
  const output = config.maxOutputTokens ?? LIMITS.OUTPUT_TOKENS;
  if (!Number.isInteger(output) || output < 1 || output > LIMITS.OUTPUT_TOKENS) throw invalid('Output limit must be between 1 and 4096.');
  return { body: { contents: [{ role: 'user', parts }], generationConfig: {
    maxOutputTokens: output, thinkingConfig: { thinkingLevel: 'MINIMAL' },
    ...(config.responseMimeType ? { responseMimeType: config.responseMimeType } : {})
  } },
  // NOT a tokenizer or dollar billing promise. All five windows use these weighted quota units.
  units: textBytes + imageCount * 4096 + output };
}
export function normalizeClientNetwork(ip) {
  if (typeof ip !== 'string' || ip.length > 64 || ip.includes('%')) throw invalid('A trusted client address is required.');
  function ipv4(value) {
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return null;
    const octets = value.split('.').map(Number);
    return octets.every(v => v >= 0 && v <= 255) ? octets : null;
  }
  const v4 = ipv4(ip);
  if (v4) return v4.join('.');
  let value = ip.toLowerCase();
  if (value.includes('.')) {
    const at = value.lastIndexOf(':');
    const tail = ipv4(value.slice(at + 1));
    if (!tail) throw invalid('A trusted client address is required.');
    value = value.slice(0, at + 1) + ((tail[0] << 8) | tail[1]).toString(16) + ':' + ((tail[2] << 8) | tail[3]).toString(16);
  }
  if (!/^[0-9a-f:]+$/.test(value)) throw invalid('A trusted client address is required.');
  const halves = value.split('::');
  if (halves.length > 2) throw invalid('A trusted client address is required.');
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if ([...left, ...right].some(v => !/^[0-9a-f]{1,4}$/.test(v))) throw invalid('A trusted client address is required.');
  let words;
  if (halves.length === 1) {
    if (left.length !== 8) throw invalid('A trusted client address is required.');
    words = left;
  } else {
    if (left.length + right.length >= 8) throw invalid('A trusted client address is required.');
    words = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  }
  const nums = words.map(v => parseInt(v, 16));
  if (nums.slice(0, 5).every(v => v === 0) && nums[5] === 65535) return [nums[6] >> 8, nums[6] & 255, nums[7] >> 8, nums[7] & 255].join('.');
  return words.slice(0, 4).map(v => v.padStart(4, '0')).join(':') + '::/64';
}
const dayOf = now => new Date(now).toISOString().slice(0, 10);
async function principalFor(ip, secret) {
  const principalDay = dayOf(Date.now());
  const network = normalizeClientNetwork(ip);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(`stage3d|${principalDay}|${network}`));
  return { principal: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''), principalDay };
}
async function quotaCall(stub, path, body) {
  let timer;
  try {
    const operation = (async () => {
      const response = await stub.fetch(new Request(`https://quota.internal${path}`, {
        method: 'POST', headers: jsonHeaders, body: JSON.stringify(body)
      }));
      const result = await readJsonBounded(response, 4096, Date.now() + 2000, unavailable(), unavailable(), unavailable());
      if (!response.ok) {
        if (response.status === 429 && Number.isInteger(result?.error?.retryAfterSeconds) && result.error.retryAfterSeconds >= 1 && result.error.retryAfterSeconds <= 32 * 86400) {
          throw new ProxyError(429, 'QUOTA_EXCEEDED', 'Shared AI allowance is busy or exhausted. Local studio tools remain available.', result.error.retryAfterSeconds);
        }
        throw unavailable();
      }
      if (result?.ok !== true || (path === '/reserve' && !/^[0-9a-f-]{36}$/.test(result.leaseId || ''))) throw unavailable();
      return result;
    })();
    return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(unavailable()), 2000); })]);
  } finally { clearTimeout(timer); }
}
function sanitizedProviderResponse(data) {
  const blocked = new ProxyError(422, 'NO_USABLE_OUTPUT', 'Shared AI could not produce a usable result. Local studio tools remain available.');
  if (!isObject(data) || !Array.isArray(data.candidates) || data.candidates.length !== 1) throw blocked;
  const candidate = data.candidates[0];
  if (candidate.finishReason !== undefined && candidate.finishReason !== 'STOP') throw blocked;
  const parts = candidate.content?.parts;
  if (!Array.isArray(parts) || !parts.length || parts.length > 32) throw blocked;
  const visible = parts.filter(part => isObject(part) && !part.thought && typeof part.text === 'string');
  if (!visible.length || visible.every(part => !part.text.trim())) throw blocked;
  return { candidates: [{ content: { role: 'model', parts: visible.map(part => ({ text: part.text })) }, finishReason: 'STOP' }] };
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    let headers = headersFor('', new Set());
    let stub, leaseId;
    try {
      const origins = allowedOrigins(env);
      headers = headersFor(origin, origins);
      const url = new URL(request.url);
      if (!['/', '/generate'].includes(url.pathname) || url.search) throw new ProxyError(404, 'NOT_FOUND', 'Endpoint not found.');
      if (!origins.has(origin)) throw new ProxyError(403, 'ORIGIN_DENIED', 'An allowed studio origin is required.');
      if (request.method === 'OPTIONS') {
        const method = request.headers.get('Access-Control-Request-Method');
        const names = (request.headers.get('Access-Control-Request-Headers') || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
        if (method !== 'POST' || names.some(v => v !== 'content-type')) throw new ProxyError(403, 'PREFLIGHT_DENIED', 'Unsupported cross-origin request.');
        return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' } });
      }
      if (request.method !== 'POST') throw new ProxyError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (env.SHARED_AI_ENABLED !== undefined && env.SHARED_AI_ENABLED !== 'true') throw unavailable();
      if (typeof env.GEMINI_API_KEY !== 'string' || !env.GEMINI_API_KEY.trim() ||
          typeof env.QUOTA_HMAC_SECRET !== 'string' || env.QUOTA_HMAC_SECRET.length < 32 ||
          !env.GEMINI_QUOTA?.idFromName || !env.GEMINI_QUOTA?.get ||
          (env.GEMINI_MODEL !== undefined && env.GEMINI_MODEL !== SHARED_MODEL)) throw unavailable();
      quotaPolicy(env);
      const bodyTimeout = intEnv(env, 'BODY_TIMEOUT_MS', 5000, 10000);
      const upstreamTimeout = intEnv(env, 'UPSTREAM_TIMEOUT_MS', 12000, 20000);
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) throw new ProxyError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.');
      if (request.headers.has('Content-Encoding') && request.headers.get('Content-Encoding') !== 'identity') throw new ProxyError(415, 'UNSUPPORTED_ENCODING', 'Compressed request bodies are not supported.');
      const rawIp = request.headers.get('CF-Connecting-IP');
      normalizeClientNetwork(rawIp);
      const payload = await readJsonBounded(request, LIMITS.BODY_BYTES, Date.now() + bodyTimeout,
        new ProxyError(408, 'REQUEST_TIMEOUT', 'The request body took too long.'),
        new ProxyError(413, 'REQUEST_TOO_LARGE', 'Resize the studio frames before using shared AI.'));
      const validated = validatePayload(payload);
      const principal = await principalFor(rawIp, env.QUOTA_HMAC_SECRET);
      stub = env.GEMINI_QUOTA.get(env.GEMINI_QUOTA.idFromName(QUOTA_OBJECT_NAME));
      ({ leaseId } = await quotaCall(stub, '/reserve', { ...principal, units: validated.units }));
      const controller = new AbortController();
      const deadline = Date.now() + upstreamTimeout;
      const timeoutError = new ProxyError(504, 'UPSTREAM_TIMEOUT', 'Shared AI took too long. Local studio tools remain available.', 30);
      let timeout;
      try {
        const operation = (async () => {
          const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${SHARED_MODEL}:generateContent`, {
            method: 'POST', headers: { ...jsonHeaders, 'x-goog-api-key': env.GEMINI_API_KEY },
            body: JSON.stringify(validated.body), signal: controller.signal,
            redirect: 'error', credentials: 'omit', cache: 'no-store'
          });
          if (!response.ok) {
            cancelBody(response.body);
            throw new ProxyError(503, 'UPSTREAM_UNAVAILABLE', 'Shared AI is temporarily unavailable. Local studio tools remain available.', 30);
          }
          if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type') || '')) {
            cancelBody(response.body); throw new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Shared AI returned an unusable response.', 30);
          }
          const bad = new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Shared AI returned an unusable response.', 30);
          const data = await readJsonBounded(response, LIMITS.RESPONSE_BYTES, deadline, timeoutError, bad, bad);
          return sanitizedProviderResponse(data);
        })();
        const result = await Promise.race([operation, new Promise((_, reject) => {
          timeout = setTimeout(() => { controller.abort(); reject(timeoutError); }, upstreamTimeout);
        })]);
        return new Response(JSON.stringify(result), { headers: { ...headers, 'X-Stage3D-Model': SHARED_MODEL } });
      } catch (error) {
        if (error instanceof ProxyError) throw error;
        if (controller.signal.aborted) throw timeoutError;
        throw new ProxyError(503, 'UPSTREAM_UNAVAILABLE', 'Shared AI is temporarily unavailable. Local studio tools remain available.', 30);
      } finally { clearTimeout(timeout); controller.abort(); }
    } catch (error) { return errorResponse(error, headers); }
    finally {
      if (leaseId) {
        // Only concurrency is released. Attempts/units are NEVER refunded.
        // Failed release is safe: the bounded lease expires after 60 seconds.
        try { await quotaCall(stub, '/release', { leaseId }); } catch { /* No content logged. */ }
      }
    }
  }
};
function windows(now) {
  const date = new Date(now);
  return { minute: Math.floor(now / 60_000), day: dayOf(now), month: dayOf(now).slice(0, 7),
    minuteEnd: (Math.floor(now / 60_000) + 1) * 60_000,
    dayEnd: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1),
    monthEnd: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
  };
}
function counter(old, window) { return old?.window === window ? old : { window, requests: 0, units: 0 }; }
function activeLeases(global, now) {
  global.leases ??= {};
  for (const [id, value] of Object.entries(global.leases)) if (value.expiresAt <= now) delete global.leases[id];
  return Object.values(global.leases);
}
/** One fixed object supplies an atomic admission ledger worldwide.
 * KV operations are backed by SQLite through new_sqlite_classes.
 * Never fetch Gemini, log content, or store media inside this object. */
export class GeminiQuota {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    try {
      if (request.method !== 'POST') throw invalid();
      const path = new URL(request.url).pathname;
      const body = await readJsonBounded(request, 2048, Date.now() + 2000, unavailable(), invalid());
      if (path === '/release') {
        onlyKeys(body, ['leaseId']);
        if (!/^[0-9a-f-]{36}$/.test(body.leaseId || '')) throw invalid();
        await this.state.storage.transaction(async txn => {
          const global = await txn.get('global');
          if (global?.leases?.[body.leaseId]) {
            delete global.leases[body.leaseId];
            await txn.put('global', global);
          }
        });
        return Response.json({ ok: true });
      }
      if (path !== '/reserve') throw invalid();
      onlyKeys(body, ['principal', 'principalDay', 'units']);
      if (!/^[0-9a-f]{64}$/.test(body.principal || '') || !Number.isInteger(body.units) || body.units < 1 || body.units > 100_000) throw invalid();
      const policy = quotaPolicy(this.env);
      const result = await this.state.storage.transaction(async txn => {
        const now = Date.now();
        const win = windows(now);
        if (body.principalDay !== win.day) throw unavailable();
        const key = `ip:${win.day}:${body.principal}`;
        const global = (await txn.get('global')) || {};
        const ip = (await txn.get(key)) || {};
        global.minute = counter(global.minute, win.minute);
        global.day = counter(global.day, win.day);
        global.month = counter(global.month, win.month);
        ip.minute = counter(ip.minute, win.minute);
        ip.day = counter(ip.day, win.day);
        const leases = activeLeases(global, now);
        const deadlines = [];
        if (ip.minute.requests >= policy.ipMinute || global.minute.requests >= policy.globalMinute) deadlines.push(win.minuteEnd);
        if (ip.day.requests >= policy.ipDay || global.day.requests >= policy.globalDay || global.day.units + body.units > policy.unitsDay) deadlines.push(win.dayEnd);
        if (global.month.requests >= policy.globalMonth || global.month.units + body.units > policy.unitsMonth) deadlines.push(win.monthEnd);
        if (leases.length >= policy.concurrency) deadlines.push(Math.min(...leases.map(v => v.expiresAt)));
        const own = leases.filter(v => v.principal === body.principal);
        if (own.length >= policy.ipConcurrency) deadlines.push(Math.min(...own.map(v => v.expiresAt)));
        if (deadlines.length) throw new ProxyError(429, 'QUOTA_EXCEEDED',
          'Shared AI allowance is busy or exhausted. Local studio tools remain available.',
          Math.max(1, Math.ceil((Math.max(...deadlines) - now) / 1000)));
        for (const value of [global.minute, global.day, global.month, ip.minute, ip.day]) {
          value.requests++; value.units += body.units;
        }
        const leaseId = crypto.randomUUID();
        global.leases[leaseId] = { principal: body.principal, expiresAt: now + LIMITS.LEASE_MS };
        await txn.put('global', global);
        await txn.put(key, ip);
        if (await txn.getAlarm() === null) await txn.setAlarm(win.dayEnd + 5 * 60_000);
        return { ok: true, leaseId };
      });
      return Response.json(result);
    } catch (error) { return errorResponse(error); }
  }
  async alarm() {
    // Idempotent bounded cleanup. Keep today's and yesterday's network counters.
    await this.state.storage.transaction(async txn => {
      const now = Date.now();
      const expired = await txn.list({ prefix: 'ip:', end: `ip:${dayOf(now - DAY_MS)}:`, limit: 128 });
      if (expired.size) await txn.delete([...expired.keys()]);
      const global = await txn.get('global');
      if (global) {
        const before = Object.keys(global.leases || {}).length;
        activeLeases(global, now);
        if (Object.keys(global.leases).length !== before) await txn.put('global', global);
      }
      const remaining = await txn.list({ prefix: 'ip:', limit: 1 });
      if (remaining.size) await txn.setAlarm(expired.size === 128 ? now + 1000 : windows(now).dayEnd + 5 * 60_000);
    });
  }
}
