// Optional real workerd/SQLite smoke test. Uses Miniflare already installed with
// Wrangler; it does not install packages, authenticate, deploy, or call Gemini.
// Usage: node scripts/verify-worker-runtime.mjs /path/to/miniflare/dist/src/index.js [entry-file]
import assert from 'node:assert/strict';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('Pass the installed Miniflare module path; see usage at the top of this script.');
const { Miniflare, Response: RuntimeResponse, convertV4MiniflareOptions } = await import(pathToFileURL(resolve(process.argv[2])));
const project = new URL('../', import.meta.url);
const config = JSON.parse((await readFile(new URL('wrangler.jsonc', project), 'utf8'))
  .replace(/^\s*\/\/.*$/gm, ''));
const entry = process.argv[3] ? resolve(process.argv[3]) : fileURLToPath(new URL(config.main, project));
const modules = [{ type: 'ESModule', path: entry, contents: await readFile(entry, 'utf8') }];
if (!process.argv[3]) {
  const implementation = fileURLToPath(new URL('gemini-proxy-worker.js', project));
  modules.push({ type: 'ESModule', path: implementation, contents: await readFile(implementation, 'utf8') });
}
const state = await mkdtemp(join(tmpdir(), 'stage3d-workerd-regression-'));
let runtime;
let providerCalls = 0;
const providerErrors = [];

const legacyOptions = {
  name: 'stage3d-offline-regression',
  modules,
  modulesRoot: dirname(entry),
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags || [],
  cf: false,
  logRequests: false,
  telemetry: { enabled: false },
  resourcePersistencePath: state,
  bindings: {
    ...config.vars,
    GEMINI_API_KEY: 'OFFLINE_TEST_KEY_DO_NOT_DEPLOY',
    QUOTA_HMAC_SECRET: 'OFFLINE_TEST_HMAC_SECRET_0123456789abcdef',
    GLOBAL_PER_DAY: '3',
    GLOBAL_PER_MINUTE: '100',
    MAX_CONCURRENT: '16'
  },
  durableObjects: { GEMINI_QUOTA: { className: 'GeminiQuota', useSQLite: true } },
  // Every Worker outbound request is intercepted. There is no network fallback.
  outboundService: async request => {
    try {
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
      assert.equal(url.pathname, '/v1beta/models/gemini-3.5-flash-lite:generateContent');
      assert.equal(url.search, '');
      assert.equal(request.headers.get('x-goog-api-key'), 'OFFLINE_TEST_KEY_DO_NOT_DEPLOY');
      assert.equal(request.headers.get('cf-connecting-ip'), null);
      assert.equal(request.headers.get('origin'), null);
      providerCalls++;
      return new RuntimeResponse(JSON.stringify({ candidates: [{
        content: { role: 'model', parts: [{ text: '{"ok":true}' }] },
        finishReason: 'STOP'
      }] }), { headers: { 'Content-Type': 'application/json' } });
    } catch (error) {
      providerErrors.push(String(error));
      throw error;
    }
  }
};
const options = typeof convertV4MiniflareOptions === 'function'
  ? convertV4MiniflareOptions(legacyOptions) : legacyOptions;
if (typeof convertV4MiniflareOptions === 'function') options.enableDevRegistry = false;

const body = JSON.stringify({
  model: 'gemini-flash-lite-latest',
  contents: [{ parts: [{ text: 'Return a room plan as JSON.' }] }],
  generationConfig: { temperature: 0.25, responseMimeType: 'application/json' }
});
function request(ip, withOrigin = true) {
  return runtime.dispatchFetch('https://offline-stage3d.invalid/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      ...(withOrigin ? { Origin: 'https://damr1440.github.io' } : {})
    },
    body
  });
}

try {
  runtime = new Miniflare(options);
  await runtime.ready;
  const denied = await request('203.0.113.1', false);
  assert.equal(denied.status, 403);
  assert.equal(providerCalls, 0);

  const responses = await Promise.all(Array.from({ length: 12 }, (_, i) => request(`203.0.113.${i + 2}`)));
  const statuses = responses.map(response => response.status);
  const bodies = await Promise.all(responses.map(response => response.json()));
  const diagnostic = JSON.stringify({ statuses, bodies, providerErrors });
  assert.equal(statuses.filter(status => status === 200).length, 3, diagnostic);
  assert.equal(statuses.filter(status => status === 429).length, 9, diagnostic);
  assert.equal(providerCalls, 3);
  assert.deepEqual(providerErrors, []);
  const objectIds = await runtime.listDurableObjectIds('GeminiQuota');
  assert.equal(objectIds.length, 1);
  await runtime.dispose();
  runtime = undefined;

  const storedFiles = await readdir(state, { recursive: true });
  assert(storedFiles.some(name => name.includes('sqlite')), 'Expected persisted SQLite quota state.');
  runtime = new Miniflare(options);
  await runtime.ready;
  const afterRestart = await request('198.51.100.80');
  assert.equal(afterRestart.status, 429, await afterRestart.clone().text());
  assert.equal((await afterRestart.json()).error.code, 'QUOTA_EXCEEDED');
  assert.equal(providerCalls, 3);

  console.log(JSON.stringify({
    result: 'PASS',
    runtime: 'Miniflare/workerd with SQLite Durable Objects',
    missingOriginStatus: denied.status,
    concurrentRequests: 12,
    admitted: 3,
    quotaDenied: 9,
    providerMockCalls: providerCalls,
    quotaObjectInstances: objectIds.length,
    restartPreservedQuotaStatus: afterRestart.status,
    productionProviderCalls: 0
  }, null, 2));
} finally {
  if (runtime) await runtime.dispose();
  await rm(state, { recursive: true, force: true });
}
