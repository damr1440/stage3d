import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { GeminiQuota } from '../gemini-proxy-worker.js';

const config = JSON.parse((await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
  .replace(/^\s*\/\/.*$/gm, ''));

test('the configured deployment entry exports only Cloudflare handlers and the quota class', async () => {
  const entry = await import(new URL(`../${config.main}`, import.meta.url));
  assert.deepEqual(Object.keys(entry).sort(), ['GeminiQuota', 'default']);
  assert.equal(entry.default, worker);
  assert.equal(entry.GeminiQuota, GeminiQuota);
});

test('the deployment enables redirect rejection required to keep the provider key on the pinned host', () => {
  assert(config.compatibility_flags?.includes('fetch_redirect_error'));
});
