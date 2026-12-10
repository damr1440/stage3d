/** Offline contract integration: shipped browser transport -> Worker -> persistent quota -> mocked Gemini. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import worker, { GeminiQuota } from '../gemini-proxy-worker.js';
import { JPEG, makeQuotaNamespace, success } from './helpers.mjs';

const transportSource = await readFile(new URL('../gemini-transport.js', import.meta.url), 'utf8');
globalThis.fetch = async () => { throw new Error('UNMOCKED_NETWORK_FORBIDDEN'); };

function integration(t, overrides = {}) {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-10T12:00:00.000Z'));
  const env = {
    GEMINI_API_KEY: 'TEST_ONLY_SHARED_KEY_NEVER_DEPLOY',
    QUOTA_HMAC_SECRET: 'TEST_ONLY_HMAC_SECRET_0123456789abcdef',
    ...overrides
  };
  const quota = makeQuotaNamespace(GeminiQuota, env);
  env.GEMINI_QUOTA = quota.namespace;
  const browserRequests = [], providerRequests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    assert.equal(new URL(request.url).origin, 'https://generativelanguage.googleapis.com');
    providerRequests.push({ url: request.url, headers: Object.fromEntries(request.headers), body: JSON.parse(await request.clone().text()) });
    return success({ room: 'loft', walls: 4, note: 'Two-frame plan received.' });
  });

  // These two headers model browser Origin and Cloudflare's trusted edge header.
  // No request/payload rewriting is done: both production components are exercised.
  const bridge = async (url, init) => {
    browserRequests.push({ url, headers: { ...init.headers }, body: JSON.parse(init.body) });
    const headers = new Headers(init.headers);
    headers.set('Origin', 'https://damr1440.github.io');
    headers.set('CF-Connecting-IP', '203.0.113.77');
    return worker.fetch(new Request(url, { ...init, headers }), env);
  };
  const context = vm.createContext({
    URL, Headers, Request, Response, AbortController, TextDecoder, TextEncoder,
    Date, setTimeout, clearTimeout
  });
  vm.runInContext(transportSource, context, { filename: 'gemini-transport.js' });
  const transport = new context.Stage3DGemini.GeminiTransport({ fetchImpl: bridge, now: () => Date.now() });
  transport.configure({ proxyUrl: 'https://proposal.example/generate' });
  return { env, quota, transport, browserRequests, providerRequests };
}

const twoFrames = () => ({
  model: 'gemini-flash-lite-latest',
  prompt: 'Reconstruct this studio from the two room frames. Return a JSON room plan.',
  images: [JPEG, JPEG],
  jsonMode: true
});

test('integration: no consent causes zero browser, quota, or provider requests', async t => {
  const h = integration(t);
  await assert.rejects(h.transport.request(twoFrames()), error => error.code === 'LOCAL_ONLY' && error.fallback === 'local');
  assert.equal(h.browserRequests.length, 0);
  assert.equal(h.quota.requests.length, 0);
  assert.equal(h.providerRequests.length, 0);
  assert.equal(h.transport.state().available, false);
});

test('integration: actual two-JPEG studio payload traverses proxy and persistent quota and parses the reply', async t => {
  const h = integration(t);
  h.transport.setConsent(true);
  const result = await h.transport.request(twoFrames());
  assert.equal(result.room, 'loft');
  assert.equal(result.walls, 4);
  assert.equal(h.browserRequests.length, 1);
  assert.equal(h.providerRequests.length, 1);
  const browser = h.browserRequests[0];
  assert.equal(browser.body.model, 'gemini-flash-lite-latest');
  assert.equal(browser.body.contents[0].parts[1].inline_data.data, JPEG);
  assert.equal(browser.headers['x-goog-api-key'], undefined);
  assert(!JSON.stringify(browser).includes(h.env.GEMINI_API_KEY));
  const provider = h.providerRequests[0];
  assert(provider.url.endsWith('/gemini-3.5-flash-lite:generateContent'));
  assert.equal(provider.body.generationConfig.maxOutputTokens, 4096);
  assert.equal(provider.headers['x-goog-api-key'], h.env.GEMINI_API_KEY);
  assert.equal(provider.headers['cf-connecting-ip'], undefined);
  for (const part of provider.body.contents[0].parts.slice(1)) {
    assert.equal(part.inlineData.mimeType, 'image/jpeg');
    assert.equal(part.inlineData.data, JPEG);
  }
  assert.equal(h.quota.requests.filter(record => record.url.endsWith('/reserve')).length, 1);
  assert.equal(h.quota.requests.filter(record => record.url.endsWith('/release')).length, 1);
  assert.equal(h.transport.state().actualModel, 'gemini-3.5-flash-lite');
  assert.equal(h.transport.state().verified, true);
  assert.equal(h.transport.state().pending, false);
});

test('integration: persistent daily 429 becomes a long client cooldown and prevents a third dispatch', async t => {
  const h = integration(t, { IP_PER_DAY: '1' });
  h.transport.setConsent(true);
  await h.transport.request(twoFrames());
  h.quota.restart();
  await assert.rejects(h.transport.request(twoFrames()), error => {
    assert.equal(error.code, 'QUOTA_LIMITED');
    assert.equal(error.fallback, 'local');
    assert.equal(error.retryAfterSeconds, 12 * 60 * 60);
    return true;
  });
  assert.equal(h.browserRequests.length, 2);
  assert.equal(h.providerRequests.length, 1);
  assert.equal(h.transport.state().coolingDown, true);
  assert.equal(h.transport.state().available, false);
  assert.equal(h.transport.state().cooldownUntil, Date.parse('2026-12-11T00:00:00.000Z'));
  await assert.rejects(h.transport.request(twoFrames()), error => error.code === 'LOCAL_PAUSED');
  assert.equal(h.browserRequests.length, 2);
  assert.equal(h.providerRequests.length, 1);
});

test('integration: unavailable durable storage returns 503, no provider call, and a client local pause', async t => {
  const h = integration(t);
  h.quota.storage.fail = true;
  h.transport.setConsent(true);
  await assert.rejects(h.transport.request(twoFrames()), error => {
    assert.equal(error.code, 'REMOTE_UNAVAILABLE');
    assert.equal(error.fallback, 'local');
    assert.equal(error.retryAfterSeconds, 30);
    return true;
  });
  assert.equal(h.browserRequests.length, 1);
  assert.equal(h.providerRequests.length, 0);
  assert.equal(h.transport.state().coolingDown, true);
  assert.equal(h.transport.state().verified, false);
  await assert.rejects(h.transport.request(twoFrames()), error => error.code === 'LOCAL_PAUSED');
  assert.equal(h.browserRequests.length, 1);
});
