import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../gemini-transport.js', import.meta.url), 'utf8');
const PROXY = 'https://shared.example.test/';
const KEY = 'AIza_TestKeyKeptOnlyInMemory12345';
const REQUEST = { model: 'gemini-3.5-flash', prompt: 'Return a room plan.' };
const good = (value = { ok: true }) => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] });

function transport(options = {}, { consent = true, key = '' } = {}) {
  const context = vm.createContext({ URL, TextDecoder, AbortController, setTimeout, clearTimeout });
  vm.runInContext(source, context);
  const api = context.Stage3DGemini;
  const client = new api.GeminiTransport({ fetchImpl: async () => good(), ...options });
  client.configure({ proxyUrl: PROXY, apiKey: key });
  if (consent) client.setConsent(true);
  return { client, api };
}

test('remote requests require explicit consent; configuration is never verification', async () => {
  let calls = 0;
  const { client } = transport({ fetchImpl: async () => { calls++; return good(); } }, { consent: false });
  assert.equal(client.state().verified, false);
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_ONLY' });
  assert.equal(calls, 0);
  client.setConsent(true);
  assert.equal(client.state().verified, false);
  assert.equal((await client.request(REQUEST)).ok, true);
  assert.equal(client.state().verified, true);
});

test('existing two-image studio wire format is preserved and shared credentials are omitted', async () => {
  let seen;
  const { client } = transport({ fetchImpl: async (url, options) => {
    seen = { url, ...options };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"width":12}' }] } }] }), {
      headers: { 'X-Stage3D-Model': 'gemini-3.5-flash-lite' }
    });
  } });
  const output = await client.request({ ...REQUEST, images: ['image-A', 'image-B'] });
  assert.equal(output.width, 12);
  const body = JSON.parse(seen.body);
  assert.deepEqual(body, {
    model: REQUEST.model,
    contents: [{ parts: [{ text: REQUEST.prompt }, { inline_data: { mime_type: 'image/jpeg', data: 'image-A' } }, { inline_data: { mime_type: 'image/jpeg', data: 'image-B' } }] }],
    generationConfig: { temperature: 0.25, responseMimeType: 'application/json' }
  });
  assert.equal(seen.url, PROXY);
  assert.equal(seen.headers['x-goog-api-key'], undefined);
  assert.equal(seen.credentials, 'omit');
  assert.equal(seen.cache, 'no-store');
  assert.equal(seen.referrerPolicy, 'no-referrer');
  assert.equal(seen.redirect, 'error');
  assert.equal(client.state().actualModel, 'gemini-3.5-flash-lite');
});

test('personal key goes only to the fixed Google origin in a header', async () => {
  let seen;
  const { client } = transport({ fetchImpl: async (url, options) => { seen = { url, ...options }; return good(); } }, { key: KEY });
  await client.request(REQUEST);
  const url = new URL(seen.url);
  assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
  assert.equal(url.search, '');
  assert.equal(seen.headers['x-goog-api-key'], KEY);
  assert.equal(seen.body.includes(KEY), false);
  const body = JSON.parse(seen.body);
  assert.equal(body.model, undefined);
  assert.equal(body.generationConfig.maxOutputTokens, 4096);
  assert.equal(body.generationConfig.candidateCount, undefined);
});

test('unsafe proxy URLs cannot be configured', () => {
  const { api } = transport();
  for (const url of ['http://example.test', 'https://user:pass@example.test', 'https://example.test/?key=private',
    'https://example.test/#secret', 'file:///tmp/data', '//example.test', 'https://example.test/?',
    'https://example.test/#', 'https://exam\nple.test/', 'https://example.test\\@other.test']) {
    assert.throws(() => api.normalizeProxyUrl(url), { code: 'INVALID_ENDPOINT' }, url);
  }
  assert.equal(api.normalizeProxyUrl('https://example.test/gemini'), 'https://example.test/gemini');
});

test('invalid personal key is rejected before an HTTP request', () => {
  const { client } = transport();
  assert.throws(() => client.configure({ apiKey: 'secret\r\nx-header: bad', proxyUrl: PROXY }), { code: 'INVALID_KEY' });
});

test('endpoint and key changes revoke consent and verification', async () => {
  const { client } = transport();
  await client.request(REQUEST);
  client.configure({ proxyUrl: 'https://other.example.test/' });
  assert.equal(client.state().consented, false);
  assert.equal(client.state().verified, false);
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_ONLY' });
  client.setConsent(true);
  client.configure({ proxyUrl: 'https://other.example.test/', apiKey: KEY });
  assert.equal(client.state().consented, false);
});

test('monthly 429 Retry-After survives consent toggles and endpoint changes, without retry', async () => {
  let now = 1000;
  let calls = 0;
  const { client } = transport({ now: () => now, fetchImpl: async () => {
    calls++;
    return calls === 1 ? Response.json({ error: { code: 'GLOBAL_MONTHLY_QUOTA', retryAfterSeconds: 2592000 } }, { status: 429, headers: { 'Retry-After': '2592000' } }) : good();
  } });
  await assert.rejects(client.request(REQUEST), { code: 'QUOTA_LIMITED', retryAfterSeconds: 2592000 });
  client.setConsent(false); client.setConsent(true);
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_PAUSED' });
  client.configure({ proxyUrl: 'https://different.example.test/' });
  client.configure({ proxyUrl: PROXY }); client.setConsent(true);
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_PAUSED' });
  assert.equal(calls, 1);
  now += 2592000001;
  await client.request(REQUEST);
  assert.equal(calls, 2);
});

test('HTTP-date Retry-After is respected', async () => {
  const now = Date.parse('2026-12-10T17:00:00Z');
  const { client } = transport({ now: () => now, fetchImpl: async () => new Response('{}', {
    status: 429, headers: { 'Retry-After': 'Fri, 11 Dec 2026 17:00:00 GMT' }
  }) });
  await assert.rejects(client.request(REQUEST), { retryAfterSeconds: 86400 });
});

for (const status of [404, 503]) test(`${status} does not trigger a second model request`, async () => {
  let calls = 0;
  const { client } = transport({ fetchImpl: async () => { calls++; return new Response('{}', { status }); } });
  await assert.rejects(client.request(REQUEST), { code: 'REMOTE_UNAVAILABLE' });
  assert.equal(calls, 1);
  assert.equal(client.state().pending, false);
  assert.equal(client.state().coolingDown, true);
});

test('503 defaults to a 30-second cooldown and recovers after it expires', async () => {
  let now = 0;
  let calls = 0;
  const { client } = transport({ now: () => now, fetchImpl: async () => ++calls === 1 ? new Response('{}', { status: 503 }) : good() });
  await assert.rejects(client.request(REQUEST), { retryAfterSeconds: 30 });
  now = 29999;
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_PAUSED' });
  now = 30000;
  await client.request(REQUEST);
  assert.equal(calls, 2);
});

test('network exceptions are redacted and trigger a 15-second cooldown', async () => {
  const { client } = transport({ fetchImpl: async () => { throw new Error(`${KEY}: private camera prompt 192.0.2.44`); } });
  await assert.rejects(client.request(REQUEST), error => {
    assert.equal(error.code, 'NETWORK_ERROR');
    assert.equal(error.message.includes(KEY), false);
    assert.equal(error.message.includes('private camera'), false);
    assert.equal(error.retryAfterSeconds, 15);
    return true;
  });
});

test('upstream errors never expose provider messages or prompt/key/IP echoes', async () => {
  const { client } = transport({ fetchImpl: async () => Response.json({ error: { message: `${KEY} private-prompt 192.0.2.44` } }, { status: 403 }) });
  await assert.rejects(client.request(REQUEST), error => {
    assert.equal(error.code, 'REMOTE_UNAVAILABLE');
    assert.doesNotMatch(error.message, /AIza|private-prompt|192\.0\.2/);
    return true;
  });
});

test('deadline covers a stalled response body after successful headers', async () => {
  let fireTimeout;
  let clears = 0;
  let cancelled = false;
  const { client } = transport({
    setTimer: fn => { fireTimeout = fn; return 1; }, clearTimer: () => { clears++; },
    fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }))
  });
  const pending = client.request(REQUEST);
  await new Promise(setImmediate);
  assert.equal(clears, 0, 'deadline must still be armed after headers');
  fireTimeout();
  await assert.rejects(pending, { code: 'TIMEOUT' });
  assert.equal(clears, 1);
  assert.equal(cancelled, true);
  assert.equal(client.state().pending, false);
});

test('a monthly quota header is retained when the error body stalls', async () => {
  let fireTimeout;
  const { client } = transport({ now: () => 0,
    setTimer: fn => { fireTimeout = fn; return 1; }, clearTimer() {},
    fetchImpl: async () => new Response(new ReadableStream({}), { status: 429, headers: { 'Retry-After': '2592000' } })
  });
  const pending = client.request(REQUEST);
  await new Promise(setImmediate);
  fireTimeout();
  await assert.rejects(pending, { code: 'TIMEOUT' });
  assert.equal(client.state().cooldownUntil, 2592000000);
});

test('single flight rejects concurrent requests but preserves sequential workflows', async () => {
  let release;
  let calls = 0;
  const { client } = transport({ fetchImpl: async () => {
    calls++;
    if (calls === 1) return await new Promise(resolve => { release = resolve; });
    return good();
  } });
  const first = client.request(REQUEST);
  await assert.rejects(client.request(REQUEST), { code: 'LOCAL_BUSY' });
  assert.equal(client.state().pending, true);
  release(good());
  await first;
  await client.request(REQUEST);
  assert.equal(calls, 2);
});

test('revoking consent aborts pending requests and stale responses cannot verify a new endpoint', async () => {
  let release;
  let signal;
  const { client } = transport({ fetchImpl: async (_url, options) => {
    signal = options.signal;
    return await new Promise(resolve => { release = resolve; });
  } });
  const pending = client.request(REQUEST);
  client.configure({ proxyUrl: 'https://new.example.test/' });
  await assert.rejects(pending, { code: 'REQUEST_CANCELLED' });
  assert.equal(signal.aborted, true);
  release(good());
  await new Promise(setImmediate);
  assert.equal(client.state().verified, false);
  assert.equal(client.state().consented, false);
});

test('response size is limited even without Content-Length', async () => {
  let cancelled = false;
  const { client } = transport({ fetchImpl: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(512 * 1024 + 1)); },
    cancel() { cancelled = true; }
  })) });
  await assert.rejects(client.request(REQUEST), { code: 'INVALID_RESPONSE' });
  assert.equal(cancelled, true);
});

test('oversize declared responses are rejected and cancelled before decoding', async () => {
  let cancelled = false;
  const { client } = transport({ fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    headers: { 'Content-Length': String(512 * 1024 + 1) }
  }) });
  await assert.rejects(client.request(REQUEST), { code: 'INVALID_RESPONSE' });
  assert.equal(cancelled, true);
});

for (const [label, payload] of [
  ['malformed outer JSON', 'not JSON'],
  ['empty candidates', JSON.stringify({ candidates: [] })],
  ['blocked content', JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: '{}' }] } }] })],
  ['truncated content', JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{}' }] } }] })],
  ['primitive studio data', JSON.stringify({ candidates: [{ content: { parts: [{ text: 'true' }] } }] })],
  ['invalid model JSON', JSON.stringify({ candidates: [{ content: { parts: [{ text: '{secret' }] } }] })]
]) test(`${label} fails gracefully without verification`, async () => {
  const { client } = transport({ fetchImpl: async () => new Response(payload) });
  await assert.rejects(client.request(REQUEST), { code: 'INVALID_RESPONSE' });
  assert.equal(client.state().verified, false);
});

test('thought parts are excluded and fenced JSON remains compatible', async () => {
  const { client } = transport({ fetchImpl: async () => Response.json({ candidates: [{ content: { parts: [
    { thought: true, text: 'private reasoning' }, { text: '```json\n{"ok":true}\n```' }
  ] } }] }) });
  assert.equal((await client.request(REQUEST)).ok, true);
});

test('plain text response option remains supported', async () => {
  const { client } = transport({ fetchImpl: async () => Response.json({ candidates: [{ content: { parts: [{ text: 'A studio.' }] } }] }) });
  assert.equal(await client.request({ ...REQUEST, jsonMode: false }), 'A studio.');
});

test('invalid model and excessive image count cannot start a request', async () => {
  let calls = 0;
  const { client } = transport({ fetchImpl: async () => { calls++; return good(); } });
  await assert.rejects(client.request({ ...REQUEST, model: '../other?key=x' }), { code: 'INVALID_REQUEST' });
  await assert.rejects(client.request({ ...REQUEST, images: ['a', 'b', 'c'] }), { code: 'INVALID_REQUEST' });
  assert.equal(calls, 0);
});
