import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const transportSource = await readFile(new URL('../gemini-transport.js', import.meta.url), 'utf8');
const videoToolsSource = await readFile(new URL('../stage3d-video-tools.js', import.meta.url), 'utf8');
const twoFrameStart = html.indexOf('    const twoFrameSetStudio = {');
const twoFrameEnd = html.indexOf('    const setDirector = {', twoFrameStart);
const twoFrameSource = html.slice(twoFrameStart, twoFrameEnd);
const studioStart = html.indexOf('    const geminiStudio = {');
const studioEnd = html.indexOf('\n    function openGeminiModal()', studioStart);
assert.ok(studioStart > 0 && studioEnd > studioStart);
const studioSource = html.slice(studioStart, studioEnd);
const directorStart = html.indexOf('      async executePrompt(rawPrompt, allowGemini = true) {');
const directorEnd = html.indexOf('\n      }\n    };', directorStart) + '\n      }'.length;
const directorMethod = html.slice(directorStart, directorEnd);
const DEFAULT = 'https://stage3d-gemini.stage3d-damr1440.workers.dev';
const KEY = 'AIza_PersonalMemoryOnlyKey123456';

function harness({ consent = false, response, initialStorage = {}, hash = '', missingTransport = false } = {}) {
  const stored = new Map(Object.entries(initialStorage));
  const logs = [];
  const toasts = [];
  const historyWrites = [];
  const elements = new Map();
  const createdCanvases = [];
  const state = { width: 11.4, height: 6.4, depth: 11, spaciousness: 1, exposure: 1, contrast: 1, saturation: 1, temp: 0 };
  const reference = { width: 640, height: 360, referenceFixture: true };
  const capture = { id: 'room-fixture', rawMain: reference, canvases: { main: reference } };
  const counters = { requests: 0, builds: 0, refinements: 0, art: 0, lighting: 0, rendered: 0, renders: 0 };
  const localResult = { backdropType: 'real_room', dominantBgHex: '#334455', recommendedKeyMode: 6, similarity: 0.2, smoothness: 0.12, spill: 0.5, personBox: [0.5, 0.44, 0.35, 0.48], sceneBlend: 0.7, lightWrap: 0.72, reason: 'Local estimate' };
  const context = vm.createContext({
    URL, URLSearchParams, TextDecoder, AbortController, setTimeout, clearTimeout, performance, Uint8ClampedArray,
    window: { location: { hash, pathname: '/stage3d/', search: '' }, addEventListener() {} },
    history: { replaceState(_state, _title, url) { historyWrites.push(url); } },
    localStorage: { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) },
    document: {
      getElementById: id => elements.get(id) || null, activeElement: null,
      createElement(tag) {
        assert.equal(tag, 'canvas');
        let source;
        const canvas = { width: 0, height: 0, getContext: () => ({
          clearRect() {}, drawImage(value) { source = value; },
          getImageData(_x, _y, width, height) {
            const data = new Uint8ClampedArray(width * height * 4);
            const value = source?.referenceFixture ? 200 : state.exposure * 100;
            for (let i = 0; i < data.length; i += 4) {
              data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255;
            }
            return { data };
          }
        }), toDataURL: () => 'data:image/jpeg;base64,jpeg-fixture' };
        createdCanvases.push(canvas);
        return canvas;
      }
    },
    activeInspectorTab: 'none', currentTime: 0, camManualOverride: false, selectedObjId: null, engine: { ok: true },
    canvas: { width: 512, height: 360 },
    clamp: (v, min, max) => Math.min(max, Math.max(min, v)),
    escapeHtml: value => String(value),
    showToast: value => toasts.push(String(value)),
    ensureEnvStageState: () => state,
    envStageStudio: {
      getActiveCapture: () => capture,
      selectRealtimeLightSource: () => ({ kind: 'webcam', label: 'Webcam', ready: true }),
      makeThumbDataUrl: () => 'data:image/jpeg;base64,AA==',
      tickRealtimeLightMatcher: () => { counters.lighting++; },
      analyzeCapturedEnvironment() {}
    },
    setDirector: {
      swapWallArtwork(_style, label) { counters.art++; return { name: label || 'Curated art' }; },
      applySpaciousness(value) { state.spaciousness = value; },
      applyLightingMood() {}
    },
    project: { camera: { fov: 44, dist: 6.5 }, objects: [{ type: 'video_subject', name: 'Presenter', params: {} }], lighting: { floorY: -1.05 }, post: {} },
    getActiveVideoSubject: () => context.project?.objects?.[0] || null,
    snapshotProject() {}, syncAllUI() {}, syncLiveCamDock() {}, renderGreenScreenControls() {}, renderEnvStageControls() {},
    renderInspector() { counters.rendered++; }, renderLightProbeUI() {}, updateCamDirtyBadge() {},
    renderFrame() { counters.renders++; }
  });
  // The real transport and real studio object run together; only browser/GL services and HTTP are mocked.
  vm.runInContext(transportSource, context);
  vm.runInContext(videoToolsSource, context);
  const client = new context.Stage3DGemini.GeminiTransport({ fetchImpl: async () => {
    counters.requests++;
    return response ? response() : Response.json({ error: { code: 'QUOTA_UNAVAILABLE', message: 'must not be logged' } }, { status: 503 });
  } });
  context.remoteClient = missingTransport ? null : client;
  if (missingTransport) delete context.Stage3DGemini;
  vm.runInContext(`
    const DEFAULT_GEMINI_PROXY_URL = ${JSON.stringify(DEFAULT)};
    const GEMINI_DEFAULT_MODEL = 'gemini-flash-lite-latest';
    const GEMINI_VALID_MODELS = new Set(['gemini-flash-lite-latest','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-3.8-flash']);
    const geminiTransport = remoteClient;
    ${twoFrameSource}
    ${studioSource}
    globalThis.studio = geminiStudio;
    globalThis.twoFrame = twoFrameSetStudio;
    globalThis.directorMethod = ({${directorMethod}}).executePrompt;
  `, context);
  const studio = context.studio;
  context.twoFrame.frameA = reference;
  context.twoFrame.frameB = reference;
  context.twoFrame.build3DSetFromTwoFrames = async () => { counters.builds++; };
  const localRefine = context.twoFrame.runIterativePixelMatch;
  context.twoFrame.runIterativePixelMatch = function (...args) { counters.refinements++; return localRefine.apply(this, args); };
  const originalCanvasToBase64Jpeg = studio.canvasToBase64Jpeg;
  studio.log = msg => logs.push(String(msg));
  studio.syncUI = () => {};
  studio.captureLiveCameraCanvas = () => ({});
  studio.canvasToBase64Jpeg = () => 'jpeg-fixture';
  studio.analyzeCameraLocally = () => ({ ...localResult, personBox: [...localResult.personBox] });
  studio.init();
  if (consent) studio.setRemoteConsent(true);
  return { context, studio, client, state, counters, stored, logs, toasts, historyWrites, elements, createdCanvases, originalCanvasToBase64Jpeg };
}

test('the entire inline studio script still parses without changing renderer script mode', () => {
  const start = html.indexOf('  <script>\n') + '  <script>\n'.length;
  const end = html.indexOf('  </script>', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotThrow(() => new vm.Script(html.slice(start, end)));
  assert.ok(html.includes('<script src="./gemini-transport.js"></script>'));
});

test('initialization is local, removes legacy secrets, and strips hostile setup fragments without importing', () => {
  const h = harness({ initialStorage: { stage3d_gemini_key: KEY, stage3d_gemini_proxy_url: 'https://old.example.test/' },
    hash: '#gemini_key=malicious-key&gemini_proxy=https%3A%2F%2Fattacker.example.test&view=room' });
  assert.equal(h.studio.apiKey, '');
  assert.equal(h.studio.proxyUrl, `${DEFAULT}/`);
  assert.equal(h.studio.isConnected(), false);
  assert.equal(h.counters.requests, 0);
  assert.equal(h.stored.has('stage3d_gemini_key'), false);
  assert.equal(h.stored.has('stage3d_gemini_proxy_url'), false);
  assert.deepEqual(h.historyWrites, ['/stage3d/#view=room']);
  assert.equal(h.logs.join(' ').includes('malicious-key'), false);
});

test('an explicitly saved safe endpoint is remembered while consent is never restored', () => {
  const h = harness({ initialStorage: { stage3d_gemini_proxy_v2: 'https://custom.example.test/gemini' } });
  assert.equal(h.studio.proxyUrl, 'https://custom.example.test/gemini');
  assert.equal(h.studio.isConnected(), false);
  assert.equal(h.counters.requests, 0);
});

test('personal keys remain in memory and changing credentials revokes consent', () => {
  const h = harness({ consent: true });
  assert.equal(h.studio.saveConfig(KEY, 'gemini-3.5-flash'), true);
  assert.equal(h.studio.apiKey, KEY);
  assert.equal(h.studio.isConnected(), false);
  assert.equal([...h.stored.values()].some(value => String(value).includes(KEY)), false);
});

test('unsafe endpoints are rejected and safe Settings changes require another opt-in', () => {
  const h = harness({ consent: true });
  const original = h.studio.proxyUrl;
  h.studio.saveProxyUrl('http://private.example.test/');
  assert.equal(h.studio.proxyUrl, original);
  h.studio.saveProxyUrl('https://custom.example.test/gemini');
  assert.equal(h.studio.isConnected(), false);
  assert.equal(h.stored.get('stage3d_gemini_proxy_v2'), 'https://custom.example.test/gemini');
});

test('all tested studio workflows remain local before opt-in', async () => {
  const h = harness();
  const subj = { params: {} };
  await h.studio.calibrateBackgroundRemoval(subj, true);
  await h.studio.analyzeTwoFrameSetWithGemini();
  await h.studio.runGeminiVisionMatch();
  await h.studio.generateCustomWallArtWithGemini('a peaceful sea');
  await h.studio.polishRealtimeRender(true);
  await h.studio.restyleSelectedObject({ type: 'box', name: 'Cube', material: {} });
  assert.equal(h.counters.requests, 0);
  assert.equal(subj.params.keyMode, 6);
  assert.equal(h.counters.builds, 1);
  assert.ok(h.counters.refinements >= 1);
  assert.equal(h.counters.art, 1);
  assert.equal(h.state.iblStrength, 0.86);
});

test('camera calibration falls back to local vision after a shared service error', async () => {
  const h = harness({ consent: true });
  const subj = { params: {} };
  const result = await h.studio.calibrateBackgroundRemoval(subj, true);
  assert.equal(result.reason, 'Local estimate');
  assert.equal(subj.params.keyMode, 6);
  assert.equal(subj.params.keyColor, '#334455');
  assert.equal(h.counters.requests, 1);
  assert.equal(h.studio.busy, false);
  assert.equal(h.studio.isConnected(), false);
  assert.doesNotMatch(h.logs.join(' '), /must not be logged/);
});

test('two-frame reconstruction invokes the existing local builder on quota failure', async () => {
  const h = harness({ consent: true, response: () => Response.json({ error: { retryAfterSeconds: 86400 } }, { status: 429 }) });
  await h.studio.analyzeTwoFrameSetWithGemini();
  assert.equal(h.counters.requests, 1);
  assert.equal(h.counters.builds, 1);
});

test('vision matching still performs local pixel refinement after upstream failure', async () => {
  const h = harness({ consent: true });
  await h.studio.runGeminiVisionMatch();
  assert.equal(h.counters.requests, 1);
  assert.equal(h.counters.refinements, 1);
});

test('three-pass refinement preserves the current set and completes locally after the first provider failure', async () => {
  const h = harness({ consent: true });
  await h.studio.runIterativeGeminiReconstruction(3, 'Local fallback test');
  assert.equal(h.counters.requests, 1);
  assert.equal(h.counters.builds, 0);
  assert.equal(h.counters.refinements, 3);
  assert.equal(h.studio.iterRunning, false);
  assert.equal(h.studio.iterHistory.length, 5);
  assert.equal(h.studio.iterHistory[0].score, null);
  assert.ok(h.studio.iterHistory.slice(2).every(pass => Number.isFinite(pass.score) && pass.source === 'local'));
  assert.doesNotMatch(h.toasts.join(' '), /95%|visual match|similarity\)!/);
  assert.match(h.toasts.at(-1), /RGB agreement/);
});

test('wall art uses the existing curated fallback if remote generation fails', async () => {
  const h = harness({ consent: true });
  const result = await h.studio.generateCustomWallArtWithGemini('a peaceful sea');
  assert.equal(result.name, 'a peaceful sea');
  assert.equal(h.counters.art, 1);
  assert.equal(h.counters.requests, 1);
});

test('director failure returns control to the actual existing local command parser', async () => {
  const h = harness({ consent: true });
  await h.context.directorMethod.call(h.context.setDirector, 'make room more spacious');
  assert.equal(h.counters.requests, 1);
  assert.equal(h.state.spaciousness, 1.32);
});

test('render polish keeps its local lighting and material adjustment path', async () => {
  const h = harness({ consent: true });
  await h.studio.polishRealtimeRender(true);
  assert.equal(h.counters.requests, 1);
  assert.equal(h.state.iblReflections, true);
  assert.equal(h.state.iblStrength, 0.86);
  assert.equal(h.state.shadowCatcher, 0.90);
});

test('selected object restyle still changes material locally without changing its geometry', async () => {
  const h = harness({ consent: true });
  const obj = { type: 'box', name: 'Cube', pos: [1, 2, 3], material: { color: '#ffffff' } };
  await h.studio.restyleSelectedObject(obj);
  assert.equal(h.counters.requests, 1);
  assert.equal(obj.material.color, '#0f172a');
  assert.deepEqual(obj.pos, [1, 2, 3]);
});

test('webcam lighting starts the local realtime matcher even when the remote request fails', async () => {
  const h = harness({ consent: true });
  await h.studio.matchLightingFromWebcamWithGemini();
  assert.equal(h.state.lightMatchMode, 'realtime');
  assert.equal(h.counters.lighting, 1);
  assert.equal(h.counters.requests, 1);
});

test('live-assist tick does not send during quota cooldown or after opt-out', async () => {
  const h = harness({ consent: true });
  await h.studio.callGemini({ prompt: 'test' }).catch(() => {});
  h.studio.liveAssist = true;
  h.studio.tickLiveAssist(999999);
  assert.equal(h.counters.requests, 1);
  h.studio.setRemoteConsent(false);
  assert.equal(h.studio.liveAssist, false);
  h.studio.tickLiveAssist(1999999);
  assert.equal(h.counters.requests, 1);
});

test('connection check never reports success for null data', async () => {
  const h = harness({ consent: true });
  h.studio.callGemini = async () => null;
  await h.studio.testConnection();
  assert.equal(h.toasts.some(value => /verified/i.test(value)), false);
  assert.ok(h.toasts.some(value => /check failed/i.test(value)));
});

test('connection check refuses to silently save an edited proxy destination', async () => {
  const h = harness({ consent: true });
  h.elements.set('gemini-proxy-url', { value: 'https://attacker.example.test/' });
  await h.studio.testConnection();
  assert.equal(h.counters.requests, 0);
  assert.equal(h.studio.proxyUrl, `${DEFAULT}/`);
  assert.ok(h.toasts.some(value => /Save Proxy first/.test(value)));
});

test('shared status states server-selected model and never claims automatic verified access', () => {
  const h = harness({ consent: true });
  assert.equal(h.studio.connectionLabel(), 'SHARED READY · SERVER BUDGET MODEL');
  assert.equal(h.client.state().verified, false);
  h.studio.setRemoteConsent(false);
  assert.equal(h.studio.connectionLabel(), 'LOCAL STUDIO');
});

test('portrait capture is resized on both axes to fit the Worker validation limit', () => {
  const h = harness();
  assert.equal(h.originalCanvasToBase64Jpeg.call(h.studio, { width: 1080, height: 1920 }, 640), 'jpeg-fixture');
  assert.equal(h.createdCanvases.at(-1).width, 576);
  assert.equal(h.createdCanvases.at(-1).height, 1024);
  h.originalCanvasToBase64Jpeg.call(h.studio, { width: 3840, height: 2160 }, 5000);
  assert.equal(h.createdCanvases.at(-1).width, 1024);
  assert.equal(h.createdCanvases.at(-1).height, 576);
});

test('missing optional transport leaves local studio fallbacks usable', async () => {
  const h = harness({ missingTransport: true });
  assert.equal(h.studio.isConnected(), false);
  await h.studio.analyzeTwoFrameSetWithGemini();
  const subj = { params: {} };
  await h.studio.calibrateBackgroundRemoval(subj, true);
  assert.equal(h.counters.builds, 1);
  assert.equal(subj.params.keyMode, 6);
  assert.equal(h.counters.requests, 0);
});

test('valid remote camera data still reaches the existing bounded studio adjustment logic', async () => {
  const h = harness({ consent: true, response: () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
    backdropType: 'real_room', dominantBgHex: '#224466', recommendedKeyMode: 6, similarity: 0.22,
    smoothness: 0.14, spill: 0.55, sceneBlend: 0.75, lightWrap: 0.8,
    personBounds: { left: 0.2, top: 0.05, right: 0.8, bottom: 0.95 }, reason: 'Estimated backdrop.'
  }) }] } }] }) });
  const subj = { params: {} };
  await h.studio.calibrateBackgroundRemoval(subj, true);
  assert.equal(h.counters.requests, 1);
  assert.equal(subj.params.keyColor, '#224466');
  assert.equal(subj.params.sceneBlend, 0.75);
  assert.equal(subj.params.personBox.length, 4);
  assert.equal(h.client.state().verified, true);
});

test('valid remote director response preserves existing actions without local duplication', async () => {
  const h = harness({ consent: true, response: () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
    spaciousness: 1.6, summary: 'Expanded the room.'
  }) }] } }] }) });
  await h.context.directorMethod.call(h.context.setDirector, 'make room more spacious');
  assert.equal(h.state.spaciousness, 1.6);
  assert.equal(h.counters.requests, 1);
});
