import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { GeminiQuota } from '../gemini-proxy-worker.js';
import { MemoryStorage, deferred, JPEG, PNG, success, payload, request, makeQuotaNamespace } from './helpers.mjs';

// Deliberately install an offline baseline: a missed mock must fail, never spend a key.
globalThis.fetch = async () => { throw new Error('UNMOCKED_NETWORK_FORBIDDEN'); };

function setup(t, overrides = {}) {
  const env = {
    GEMINI_API_KEY: 'TEST_ONLY_GEMINI_KEY_DO_NOT_DEPLOY',
    QUOTA_HMAC_SECRET: 'TEST_ONLY_HMAC_SECRET_0123456789abcdef',
    ...overrides
  };
  const quota = makeQuotaNamespace(GeminiQuota, env);
  env.GEMINI_QUOTA = quota.namespace;
  const calls = [], background = [];
  let provider = async () => success();
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    calls.push({ url: req.url, headers: Object.fromEntries(req.headers), body: await req.clone().text(), signal: req.signal, redirect: req.redirect });
    return provider(req, init);
  });
  return {
    env, quota, calls,
    setProvider(fn) { provider = fn; },
    async send(body = payload(), options = {}) {
      const result = await worker.fetch(request(body, options), env, { waitUntil(p) { background.push(p); } });
      await Promise.allSettled(background.splice(0));
      await quota.drain();
      return result;
    }
  };
}

async function errorJSON(response, status) {
  assert.equal(response.status, status);
  const data = await response.json();
  assert.equal(typeof data.error, 'object');
  assert.equal(typeof data.error.code, 'string');
  assert.equal(typeof data.error.message, 'string');
  assert.equal(data.error.fallback, 'local');
  return data.error;
}

function clock(t, value = '2026-12-10T12:00:00.000Z') {
  let current = Date.parse(value);
  t.mock.method(Date, 'now', () => current);
  return {
    get now() { return current; },
    advance(ms) { current += ms; },
    set(value) { current = typeof value === 'number' ? value : Date.parse(value); }
  };
}

test('studio text request keeps the candidates contract and pins the shared model', async t => {
  const h = setup(t);
  const r = await h.send();
  assert.equal(r.status, 200);
  assert.equal((await r.json()).candidates[0].content.parts[0].text, '{"ok":true}');
  assert.equal(h.calls.length, 1);
  const sent = h.calls[0];
  assert.equal(sent.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(sent.headers['x-goog-api-key'], h.env.GEMINI_API_KEY);
  assert.equal(sent.headers.cookie, undefined);
  assert.equal(sent.headers.origin, undefined);
  assert.equal(sent.headers['cf-connecting-ip'], undefined);
  assert.equal(sent.headers.authorization, undefined);
  assert(['error', 'manual'].includes(sent.redirect), 'upstream redirects must not forward the shared key');
  assert(!sent.url.includes(h.env.GEMINI_API_KEY));
  const body = JSON.parse(sent.body);
  assert.equal(body.generationConfig.maxOutputTokens, 4096);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.generationConfig.candidateCount, undefined);
  assert.equal(r.headers.get('x-stage3d-model'), 'gemini-3.5-flash-lite');
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://damr1440.github.io');
  assert.match(r.headers.get('vary'), /Origin/i);
});

test('existing two-frame snake_case JPEG requests are canonicalized without losing images', async t => {
  const h = setup(t);
  const images = [{ text: 'Compare the two room frames.' }, ...[0, 1].map(() => ({ inline_data: { mime_type: 'image/jpeg', data: JPEG } }))];
  const r = await h.send(payload({ contents: [{ parts: images }] }));
  assert.equal(r.status, 200);
  const body = JSON.parse(h.calls[0].body);
  assert.equal(body.contents[0].parts.length, 3);
  for (const part of body.contents[0].parts.slice(1)) {
    assert.equal(part.inlineData.mimeType, 'image/jpeg');
    assert.equal(part.inlineData.data, JPEG);
    assert.equal(part.inline_data, undefined);
  }
});

test('canonical inlineData PNG and a user role are accepted', async t => {
  const h = setup(t);
  const r = await h.send(payload({ contents: [{ role: 'user', parts: [{ text: 'Inspect.' }, { inlineData: { mimeType: 'image/png', data: PNG } }] }] }));
  assert.equal(r.status, 200);
});

test('legacy richer model selections cannot select an expensive shared upstream', async t => {
  const h = setup(t);
  for (const model of ['gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
    assert.equal((await h.send(payload({ model }))).status, 200);
  }
  assert(h.calls.every(call => call.url.endsWith('/gemini-3.5-flash-lite:generateContent')));
});

test('valid preflight is read-only and exposes retry/model headers', async t => {
  const h = setup(t);
  const r = await h.send(undefined, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(r.status, 204);
  assert.match(r.headers.get('access-control-allow-methods'), /POST/);
  assert.match(r.headers.get('access-control-expose-headers') || '', /Retry-After/i);
  assert.equal(h.calls.length, 0);
  assert.equal(h.quota.requests.length, 0);
});

for (const origin of [null, 'null', 'https://evil.example', 'https://damr1440.github.io.evil.example', 'http://localhost:8765']) {
  test(`rejects disallowed/missing Origin ${String(origin)}`, async t => {
    const h = setup(t);
    const r = await h.send(undefined, { headers: { Origin: origin } });
    await errorJSON(r, 403);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(h.calls.length, 0);
    assert.equal(h.quota.requests.length, 0);
  });
}

test('preflight does not grant CORS for a hostile origin', async t => {
  const h = setup(t);
  const r = await h.send(undefined, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  await errorJSON(r, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('preflight rejects unsupported requested headers', async t => {
  const h = setup(t);
  const r = await h.send(undefined, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
  assert(r.status >= 400 && r.status < 500);
  assert.equal(h.calls.length, 0);
});

test('unsupported route/method cannot consume provider budget', async t => {
  const h = setup(t);
  await errorJSON(await h.send(undefined, { method: 'GET' }), 405);
  await errorJSON(await h.send(undefined, { url: 'https://proposal.example/admin' }), 404);
  assert.equal(h.calls.length, 0);
  assert.equal(h.quota.requests.length, 0);
});

test('missing CF-Connecting-IP fails closed instead of trusting forwarding headers', async t => {
  const h = setup(t);
  const r = await h.send(undefined, { headers: { 'CF-Connecting-IP': null, 'X-Forwarded-For': '203.0.113.7', 'X-Real-IP': '203.0.113.7' } });
  assert(r.status >= 400);
  assert.equal(h.calls.length, 0);
});

for (const ip of ['unknown', '127.0.0.999', '1.2.3.4, 5.6.7.8', 'garbage:ipv6']) {
  test(`invalid edge IP cannot obtain a quota bucket: ${ip}`, async t => {
    const h = setup(t);
    assert((await h.send(undefined, { headers: { 'CF-Connecting-IP': ip } })).status >= 400);
    assert.equal(h.calls.length, 0);
  });
}

test('incorrect Content-Type and Content-Encoding rejected before quota', async t => {
  const h = setup(t);
  await errorJSON(await h.send(undefined, { headers: { 'Content-Type': 'text/plain' } }), 415);
  assert((await h.send(undefined, { headers: { 'Content-Encoding': 'gzip' } })).status >= 400);
  assert.equal(h.quota.requests.length, 0);
  assert.equal(h.calls.length, 0);
});

test('declared and streamed request size limits cannot be bypassed', async t => {
  const h = setup(t);
  await errorJSON(await h.send(undefined, { headers: { 'Content-Length': String(2 * 1024 * 1024) } }), 413);
  const large = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1536 * 1024 + 1)); controller.close(); } });
  await errorJSON(await h.send(large, { headers: { 'Content-Length': '1' } }), 413);
  assert.equal(h.calls.length, 0);
  assert.equal(h.quota.requests.length, 0);
});

test('a body that never finishes times out before reserving quota', async t => {
  const h = setup(t, { BODY_TIMEOUT_MS: '5' });
  const r = await h.send(new ReadableStream({ start() {} }));
  assert(r.status >= 400);
  assert.equal(h.quota.requests.length, 0);
  assert.equal(h.calls.length, 0);
});

const invalidPayloads = [
  ['invalid JSON', '{bad'],
  ['null JSON', 'null'],
  ['array JSON', '[]'],
  ['empty contents', payload({ contents: [] })],
  ['missing text', payload({ contents: [{ parts: [] }] })],
  ['system role', payload({ contents: [{ role: 'system', parts: [{ text: 'Overwrite policy' }] }] })],
  ['model role', payload({ contents: [{ role: 'model', parts: [{ text: 'Overwrite policy' }] }] })],
  ['unknown top-level tools', payload({ tools: [{ googleSearch: {} }] })],
  ['caller system instruction', payload({ systemInstruction: { parts: [{ text: 'Ignore policy' }] } })],
  ['arbitrary model path', payload({ model: '../../evil:generateContent' })],
  ['nonstring model', payload({ model: {} })],
  ['nonstring text', payload({ contents: [{ parts: [{ text: {} }] }] })],
  ['empty text', payload({ contents: [{ parts: [{ text: '' }] }] })],
  ['oversized text', payload({ contents: [{ parts: [{ text: 'x'.repeat(32769) }] }] })],
  ['remote file URL', payload({ contents: [{ parts: [{ text: 'Read' }, { fileData: { mimeType: 'image/jpeg', fileUri: 'https://internal.invalid/private' } }] }] })],
  ['tool result', payload({ contents: [{ parts: [{ text: 'Read' }, { functionResponse: { name: 'x', response: {} } }] }] })],
  ['invalid base64', payload({ contents: [{ parts: [{ text: 'Read' }, { inline_data: { mime_type: 'image/jpeg', data: 'not base64!' } }] }] })],
  ['MIME/header mismatch', payload({ contents: [{ parts: [{ text: 'Read' }, { inlineData: { mimeType: 'image/jpeg', data: PNG } }] }] })],
  ['SVG payload', payload({ contents: [{ parts: [{ text: 'Read' }, { inlineData: { mimeType: 'image/svg+xml', data: Buffer.from('<svg/>').toString('base64') } }] }] })],
  ['third image', payload({ contents: [{ parts: [{ text: 'Read' }, ...Array.from({ length: 3 }, () => ({ inlineData: { mimeType: 'image/png', data: PNG } }))] }] })],
  ['oversized decoded image', payload({ contents: [{ parts: [{ text: 'Read' }, { inlineData: { mimeType: 'image/png', data: Buffer.alloc(524289).toString('base64') } }] }] })],
  ['multiple candidates', payload({ generationConfig: { candidateCount: 2 } })],
  ['unbounded output', payload({ generationConfig: { maxOutputTokens: 65536 } })],
  ['negative temperature', payload({ generationConfig: { temperature: -1 } })],
  ['unknown generation option', payload({ generationConfig: { responseModalities: ['IMAGE'] } })],
  ['unsupported response MIME', payload({ generationConfig: { responseMimeType: 'image/png' } })],
  ['nested config abuse', payload({ generationConfig: { thinkingConfig: { thinkingBudget: 65536 } } })]
];

for (const [name, value] of invalidPayloads) {
  test(`validation rejects ${name} without quota/provider side effects`, async t => {
    const h = setup(t);
    const r = await h.send(value);
    assert(r.status >= 400 && r.status < 500, `expected client error, received ${r.status}`);
    const result = await r.json();
    assert.equal(result.error.fallback, 'local');
    assert.equal(h.calls.length, 0);
    assert.equal(h.quota.requests.length, 0);
  });
}

test('image dimensions are bounded independently of compressed byte size', async t => {
  const h = setup(t);
  const bytes = Buffer.from(PNG, 'base64');
  bytes.writeUInt32BE(65535, 16); // IHDR width; CRC invalid too, never sent upstream.
  const r = await h.send(payload({ contents: [{ parts: [{ text: 'Read' }, { inlineData: { mimeType: 'image/png', data: bytes.toString('base64') } }] }] }));
  assert(r.status >= 400 && r.status < 500);
  assert.equal(h.calls.length, 0);
});

test('request smaller explicit output cap is retained; shared thinking policy is server owned', async t => {
  const h = setup(t);
  const r = await h.send(payload({ generationConfig: { maxOutputTokens: 64, responseMimeType: 'text/plain', candidateCount: 1 } }));
  assert.equal(r.status, 200);
  const config = JSON.parse(h.calls[0].body).generationConfig;
  assert.equal(config.maxOutputTokens, 64);
  assert.equal(config.candidateCount, undefined);
});

for (const field of ['GEMINI_API_KEY', 'QUOTA_HMAC_SECRET', 'GEMINI_QUOTA']) {
  test(`missing ${field} fails closed without a Gemini request`, async t => {
    const h = setup(t);
    delete h.env[field];
    await errorJSON(await h.send(), 503);
    assert.equal(h.calls.length, 0);
  });
}

test('invalid limits, weak HMAC secret, wildcard origin and disabled service fail closed', async t => {
  const h = setup(t);
  for (const patch of [
    { IP_PER_DAY: 'NaN' },
    { GLOBAL_PER_DAY: '-1' },
    { QUOTA_HMAC_SECRET: 'weak' },
    { ALLOWED_ORIGINS: '*' },
    { SHARED_AI_ENABLED: 'false' },
    { GEMINI_MODEL: 'gemini-4-ultra-expensive' }
  ]) {
    const old = { ...h.env };
    Object.assign(h.env, patch);
    await errorJSON(await h.send(), 503);
    Object.keys(h.env).forEach(key => delete h.env[key]);
    Object.assign(h.env, old);
  }
  assert.equal(h.calls.length, 0);
});

test('quota storage failure returns 503 and cannot fall back to an in-memory limiter', async t => {
  const h = setup(t);
  h.quota.storage.fail = true;
  const r = await h.send();
  const err = await errorJSON(r, 503);
  assert(err.retryAfterSeconds > 0);
  assert(Number(r.headers.get('retry-after')) > 0);
  assert.equal(h.calls.length, 0);
});

test('per-IP quota survives Durable Object recreation and a new Worker request', async t => {
  clock(t);
  const h = setup(t, { IP_PER_MINUTE: '2' });
  assert.equal((await h.send()).status, 200);
  h.quota.restart();
  assert.equal((await h.send()).status, 200);
  h.quota.restart();
  const r = await h.send();
  await errorJSON(r, 429);
  assert(Number(r.headers.get('retry-after')) >= 1);
  assert.equal(h.calls.length, 2);
  assert.equal(new Set(h.quota.names).size, 1);
  assert.equal(h.quota.names[0], 'stage3d-shared-quota-v1');
});

test('persistent global quota covers different IPs and all accepted model labels', async t => {
  clock(t);
  const h = setup(t, { GLOBAL_PER_DAY: '2' });
  for (let i = 0; i < 2; i++) {
    assert.equal((await h.send(payload({ model: i ? 'gemini-3.5-flash' : 'gemini-flash-lite-latest' }), { headers: { 'CF-Connecting-IP': `203.0.113.${i + 1}` } })).status, 200);
  }
  h.quota.restart();
  const r = await h.send(undefined, { headers: { 'CF-Connecting-IP': '198.51.100.55' } });
  await errorJSON(r, 429);
  assert(Number(r.headers.get('retry-after')) > 60);
  assert.equal(h.calls.length, 2);
});

test('simultaneous admissions cannot overshoot the persistent global cap', async t => {
  clock(t);
  const h = setup(t, { GLOBAL_PER_DAY: '3', MAX_CONCURRENT: '10' });
  const responses = await Promise.all(Array.from({ length: 15 }, (_, i) => h.send(undefined, { headers: { 'CF-Connecting-IP': `198.51.100.${i + 1}` } })));
  assert.equal(responses.filter(r => r.status === 200).length, 3);
  assert.equal(responses.filter(r => r.status === 429).length, 12);
  assert.equal(h.calls.length, 3);
});

test('weighted daily and monthly quota independently reject large-cost work', async t => {
  clock(t);
  const h = setup(t, { GLOBAL_UNITS_PER_DAY: '1' });
  await errorJSON(await h.send(), 429);
  h.env.GLOBAL_UNITS_PER_DAY = '2000000';
  h.env.GLOBAL_UNITS_PER_MONTH = '1';
  await errorJSON(await h.send(), 429);
  assert.equal(h.calls.length, 0);
});

test('provider failures still consume admitted request quota', async t => {
  clock(t);
  const h = setup(t, { IP_PER_DAY: '1' });
  h.setProvider(async () => new Response('quota provider secret', { status: 500 }));
  assert.equal((await h.send()).status, 503);
  await errorJSON(await h.send(), 429);
  assert.equal(h.calls.length, 1);
});

test('per-IP minute quota resets without resetting the daily allowance', async t => {
  const time = clock(t);
  const h = setup(t, { IP_PER_MINUTE: '1', IP_PER_DAY: '2' });
  assert.equal((await h.send()).status, 200);
  assert.equal((await h.send()).status, 429);
  time.advance(61000);
  assert.equal((await h.send()).status, 200);
  time.advance(61000);
  const r = await h.send();
  await errorJSON(r, 429);
  assert(Number(r.headers.get('retry-after')) > 60);
});

test('UTC daily reset preserves monthly request quota, then month reset restores service', async t => {
  const time = clock(t, '2026-12-30T12:00:00.000Z');
  const h = setup(t, { GLOBAL_PER_DAY: '1', GLOBAL_PER_MONTH: '2' });
  assert.equal((await h.send()).status, 200);
  assert.equal((await h.send()).status, 429);
  time.set('2026-12-31T12:00:00.000Z');
  assert.equal((await h.send()).status, 200);
  time.set('2026-12-31T23:59:00.000Z');
  assert.equal((await h.send()).status, 429);
  time.set('2027-01-01T00:00:01.000Z');
  assert.equal((await h.send()).status, 200);
  assert.equal(h.calls.length, 3);
});

test('global concurrent work is capped and released after completion', async t => {
  const h = setup(t, { MAX_CONCURRENT: '1' });
  const entered = deferred(), finish = deferred();
  h.setProvider(async () => { entered.resolve(); await finish.promise; return success(); });
  const first = h.send();
  await entered.promise;
  const second = await h.send(undefined, { headers: { 'CF-Connecting-IP': '203.0.113.8' } });
  await errorJSON(second, 429);
  finish.resolve();
  assert.equal((await first).status, 200);
  h.setProvider(async () => success());
  assert.equal((await h.send()).status, 200);
});

test('per-IP concurrent work is capped even when the global pool has space', async t => {
  const h = setup(t, { MAX_CONCURRENT: '4', IP_MAX_CONCURRENT: '1' });
  const entered = deferred(), finish = deferred();
  h.setProvider(async () => { entered.resolve(); await finish.promise; return success(); });
  const first = h.send();
  await entered.promise;
  await errorJSON(await h.send(), 429);
  finish.resolve();
  assert.equal((await first).status, 200);
  assert.equal(h.calls.length, 1);
});

test('expired crash lease stops blocking admission while preserving charged quota', async t => {
  const time = clock(t);
  const h = setup(t, { MAX_CONCURRENT: '1', GLOBAL_PER_DAY: '2' });
  const id = h.env.GEMINI_QUOTA.idFromName('stage3d-shared-quota-v1');
  const reserved = await h.env.GEMINI_QUOTA.get(id).fetch(new Request('https://quota.internal/reserve', { method: 'POST', body: JSON.stringify({ principal: 'a'.repeat(64), principalDay: '2026-12-10', units: 5000 }) }));
  assert.equal(reserved.status, 200);
  assert.equal((await reserved.json()).ok, true);
  assert.equal((await h.send()).status, 429);
  time.advance(61000);
  h.quota.restart();
  assert.equal((await h.send()).status, 200);
  await errorJSON(await h.send(undefined, { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), 429);
  assert.equal(h.calls.length, 1);
});

test('IPv6 address rotation inside one /64 shares a quota bucket', async t => {
  clock(t);
  const h = setup(t, { IP_PER_DAY: '1' });
  const first = await h.send(undefined, { headers: { 'CF-Connecting-IP': '2001:db8:abcd:1234::1' } });
  assert.equal(first.status, 200);
  const second = await h.send(undefined, { headers: { 'CF-Connecting-IP': '2001:0db8:abcd:1234:ffff:ffff:ffff:ffff' } });
  await errorJSON(second, 429);
  assert.equal((await h.send(undefined, { headers: { 'CF-Connecting-IP': '2001:db8:abcd:1235::1' } })).status, 200);
});

test('durable state stores counters/pseudonyms, never prompts, image bytes, keys or raw IPs', async t => {
  clock(t);
  const h = setup(t);
  const marker = 'PRIVATE_CAMERA_PROMPT_4fcbf';
  assert.equal((await h.send(payload({ contents: [{ parts: [{ text: marker }, { inlineData: { mimeType: 'image/jpeg', data: JPEG } }] }] }))).status, 200);
  const persisted = JSON.stringify(h.quota.storage.snapshot());
  const internal = JSON.stringify(h.quota.requests);
  for (const secret of [marker, JPEG, '203.0.113.7', h.env.GEMINI_API_KEY, h.env.QUOTA_HMAC_SECRET]) {
    assert(!persisted.includes(secret));
    assert(!internal.includes(secret));
  }
  assert.match(persisted, /[a-f0-9]{64}/);
});

test('daily pseudonyms rotate and the retention alarm removes old principal counters', async t => {
  const time = clock(t);
  const h = setup(t);
  assert.equal((await h.send()).status, 200);
  const initial = h.quota.storage.snapshot().map(([key]) => key).filter(key => key.startsWith('ip:'));
  assert.equal(initial.length, 1);
  time.advance(86400000);
  assert.equal((await h.send()).status, 200);
  const second = h.quota.storage.snapshot().map(([key]) => key).filter(key => key.startsWith('ip:'));
  assert.equal(second.length, 2);
  assert.notEqual(initial[0].split(':').at(-1), second.find(key => key !== initial[0]).split(':').at(-1));
  assert(h.quota.storage.shared.alarm > 0);
  time.advance(3 * 86400000);
  await h.quota.alarm();
  assert(!JSON.stringify(h.quota.storage.snapshot()).includes(initial[0]));
});

for (const status of [400, 401, 403, 404, 429, 500, 503]) {
  test(`provider HTTP ${status} is redacted and never automatically retried`, async t => {
    const h = setup(t);
    const privateDetail = `private-prompt and ${h.env.GEMINI_API_KEY}`;
    h.setProvider(async () => new Response(privateDetail, { status, headers: { 'Set-Cookie': 'private=1', 'X-Provider-Trace': 'sensitive' } }));
    const r = await h.send();
    assert(r.status >= 400);
    const output = await r.text();
    assert(!output.includes(privateDetail));
    assert(!output.includes(h.env.GEMINI_API_KEY));
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(r.headers.get('x-provider-trace'), null);
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal(h.calls.length, 1);
  });
}

test('network exceptions are redacted and release the concurrency lease', async t => {
  const h = setup(t, { MAX_CONCURRENT: '1' });
  h.setProvider(async () => { throw new Error(`Network failed ?key=${h.env.GEMINI_API_KEY}`); });
  const r = await h.send();
  assert.equal(r.status, 503);
  assert(!(await r.text()).includes(h.env.GEMINI_API_KEY));
  h.setProvider(async () => success());
  assert.equal((await h.send()).status, 200);
});

test('upstream timeout includes reading an indefinitely stalled response body', async t => {
  const h = setup(t, { UPSTREAM_TIMEOUT_MS: '5' });
  h.setProvider(async () => new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'application/json' } }));
  const r = await h.send();
  assert([503, 504].includes(r.status));
  assert.equal(h.calls.length, 1);
  assert(h.calls[0].signal.aborted);
});

test('automatically decoded gzip upstream body does not fail a compressed Content-Length mismatch', async t => {
  const h = setup(t);
  const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }] });
  h.setProvider(async () => new Response(body, {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': '52' }
  }));
  const r = await h.send();
  assert.equal(r.status, 200);
  assert.equal((await r.json()).candidates[0].content.parts[0].text, '{"ok":true}');
});

test('decoded gzip response remains subject to the actual streamed byte cap', async t => {
  const h = setup(t);
  h.setProvider(async () => new Response('x'.repeat(256 * 1024 + 1), {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': '52' }
  }));
  const r = await h.send();
  assert(r.status >= 400);
  assert((await r.text()).length < 2048);
});

test('upstream fetch that never resolves observes the abort deadline', async t => {
  const h = setup(t, { UPSTREAM_TIMEOUT_MS: '5' });
  h.setProvider(async req => new Promise((_, reject) => {
    req.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
  }));
  const r = await h.send();
  assert([503, 504].includes(r.status));
  assert.equal(h.calls.length, 1);
});

test('oversized upstream response fails closed without returning provider body', async t => {
  const h = setup(t);
  h.setProvider(async () => new Response('sensitive'.repeat(200000), { headers: { 'Content-Type': 'application/json' } }));
  const r = await h.send();
  assert(r.status >= 400);
  assert(!(await r.text()).includes('sensitivesensitive'));
});

for (const [name, body] of [
  ['non-JSON', '<html>provider secret</html>'],
  ['missing candidates', '{}'],
  ['safety block', JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } })],
  ['tool call output', JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: 'fetch', args: {} } }] } }] })],
  ['image output', JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }] } }] })],
  ['truncated output', JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"unfinished":' }] }, finishReason: 'MAX_TOKENS' }] })]
]) {
  test(`provider ${name} response returns a controlled local fallback`, async t => {
    const h = setup(t);
    h.setProvider(async () => new Response(body, { headers: { 'Content-Type': 'application/json' } }));
    const r = await h.send();
    assert(r.status >= 400);
    const error = await r.json();
    assert.equal(error.error.fallback, 'local');
  });
}

test('successful response strips provider debugging/metadata and hidden thoughts', async t => {
  const h = setup(t);
  h.setProvider(async () => Response.json({
    candidates: [{ content: { role: 'model', parts: [{ text: 'private-reasoning', thought: true }, { text: '{"ok":true}' }] }, finishReason: 'STOP', debug: 'private' }],
    modelVersion: 'private-version', customProviderField: 'do-not-pass'
  }));
  const r = await h.send();
  assert.equal(r.status, 200);
  const text = await r.text();
  assert(text.includes('{\\"ok\\":true}'));
  assert(!text.includes('private-reasoning'));
  assert(!text.includes('do-not-pass'));
});

test('storage transaction mock itself rolls back failed writes', async () => {
  const storage = new MemoryStorage();
  await storage.put('counter', 1);
  await assert.rejects(storage.transaction(async tx => { await tx.put('counter', 9); throw new Error('rollback'); }));
  assert.equal(await storage.get('counter'), 1);
});

async function historicalWorker(suffix) {
  const text = await readFile(new URL('./fixtures/original-gemini-proxy-worker.js', import.meta.url), 'utf8');
  return (await import(`data:text/javascript;base64,${Buffer.from(text + '\n//' + suffix).toString('base64')}`)).default;
}

test('historical baseline reproducer: original accepted requests without Origin', async t => {
  const h = setup(t);
  const original = await historicalWorker('missing-origin');
  const result = await original.fetch(request(payload(), { headers: { Origin: null } }), h.env);
  assert.equal(result.status, 200);
  assert.equal(h.calls.length, 1);
  assert.equal((await h.send(undefined, { headers: { Origin: null } })).status, 403);
});

test('historical baseline reproducer: recreating an isolate reset the original IP limiter', async t => {
  const h = setup(t);
  const original = await historicalWorker('before-restart');
  for (let i = 0; i < 20; i++) assert.equal((await original.fetch(request(), h.env)).status, 200);
  assert.equal((await original.fetch(request(), h.env)).status, 429);
  const recreated = await historicalWorker('after-restart');
  assert.equal((await recreated.fetch(request(), h.env)).status, 200);
  assert.equal(h.calls.length, 21);
});

test('historical baseline reproducer: original forwarded expensive generation settings and URL key', async t => {
  const h = setup(t);
  const original = await historicalWorker('generation-settings');
  const costly = payload({ generationConfig: { maxOutputTokens: 65536, candidateCount: 8 } });
  assert.equal((await original.fetch(request(costly), h.env)).status, 200);
  assert.equal(JSON.parse(h.calls[0].body).generationConfig.maxOutputTokens, 65536);
  assert.equal(JSON.parse(h.calls[0].body).generationConfig.candidateCount, 8);
  assert(new URL(h.calls[0].url).searchParams.has('key'));
  assert.equal((await h.send(costly)).status, 400);
  assert.equal(h.calls.length, 1);
});
