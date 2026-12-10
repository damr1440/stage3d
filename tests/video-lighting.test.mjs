import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('    const envStageStudio = {');
const end = html.indexOf('\n    function syncEnvStageBadge()', start);
assert.ok(start > 0 && end > start);
const methods = html.slice(start, end);
const captureStart = html.indexOf('      captureLiveCameraCanvas(');
const captureEnd = html.indexOf('\n      // One consent-aware transport boundary', captureStart);
const captureMethod = html.slice(captureStart, captureEnd);
const matchStart = html.indexOf('      async matchLightingFromWebcamWithGemini() {');
const matchEnd = html.indexOf('\n      // 5. Gemini Creative', matchStart);
const matchMethod = html.slice(matchStart, matchEnd);
assert.ok(captureStart > 0 && captureEnd > captureStart && matchStart > 0 && matchEnd > matchStart);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, weight) => a + (b - a) * weight;
const rgbToHex = (r, g, b) => '#' + [r, g, b].map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('');
const lerpHexColor = (from, to, weight) => rgbToHex(...[1, 3, 5].map(index => lerp(parseInt(from.slice(index, index + 2), 16), parseInt(to.slice(index, index + 2), 16), weight)));

function pixels(paint = () => [90, 90, 90]) {
  const data = new Uint8ClampedArray(64 * 36 * 4);
  for (let y = 0; y < 36; y++) for (let x = 0; x < 64; x++) {
    const color = paint(x, y);
    data.set([...color, 255], (y * 64 + x) * 4);
  }
  return data;
}

function video(data = pixels()) {
  return { readyState: 2, videoWidth: 1280, videoHeight: 720, currentTime: 1, pixels: data,
    style: {}, setAttribute() {}, play: async () => {}, srcObject: null, ended: false };
}

function harness({ mode = 'webcam', data = pixels() } = {}) {
  const counters = { draws: 0, reads: 0, paints: 0, provider: 0, permissions: 0, uploads: 0, deleted: 0, ui: 0, stopped: 0, demoLoads: 0, snapshots: 0 };
  const toasts = [];
  const logs = [], chats = [];
  const captures = [];
  const mounted = [];
  const timers = [];
  const state = { lightMatchMode: 'realtime', lightMatchStrength: 0.92, iblReflections: false, yaw: 0, activeSlot: 'main' };
  let subject = mode ? { params: { sourceMode: mode, flipX: false, mediaId: 'clip' } } : null;
  const camera = video(data);
  const ctx = {
    flipped: false, stack: [], source: null, drawFlipped: false,
    save() { this.stack.push(this.flipped); },
    restore() { this.flipped = this.stack.pop(); },
    translate() {},
    scale(x) { if (x === -1) this.flipped = !this.flipped; },
    drawImage(source) {
      counters.draws++;
      if (source.drawError) throw new Error('unreadable frame');
      this.source = source;
      this.drawFlipped = this.flipped;
    },
    getImageData() {
      counters.reads++;
      if (this.source.tainted) throw new Error('SecurityError: image source must not escape into UI');
      const original = this.source.pixels || data;
      if (!this.drawFlipped) return { data: original };
      const mirrored = new Uint8ClampedArray(original.length);
      for (let y = 0; y < 36; y++) for (let x = 0; x < 64; x++) {
        const i = (y * 64 + x) * 4;
        const j = (y * 64 + 63 - x) * 4;
        mirrored.set(original.subarray(j, j + 4), i);
      }
      return { data: mirrored };
    }
  };
  const track = { readyState: 'live', enabled: true, muted: false, stop() { counters.stopped++; this.readyState = 'ended'; } };
  const stream = { active: true, getVideoTracks: () => [track], getTracks: () => [track] };
  const media = {
    webcamActive: mode === 'webcam', webcamVideo: camera, webcamStream: mode === 'webcam' ? stream : null,
    demoActive: mode === 'demo', demoCanvas: { width: 640, height: 360, pixels: data },
    uploadedMap: new Map(),
    paintDemoTalent() { counters.paints++; },
    waitForVideoFrame: async element => element.readyState >= 2,
    updateBadge() {}
  };
  const document = {
    hidden: false,
    createElement(tag) {
      if (tag === 'canvas') return { width: 0, height: 0, getContext: () => ctx };
      if (tag === 'video') return video(data);
      throw new Error(`Unexpected element ${tag}`);
    },
    getElementById: () => null,
    body: { appendChild(element) { mounted.push(element); } }
  };
  const context = vm.createContext({
    clamp, lerp, lerpHexColor, rgbToHex, performance: { now: () => 1000 }, document,
    currentTime: 1, activeInspectorTab: 'none',
    project: { lighting: { keyColor: '#ffffff', rimColor: '#334455', keyAzimuth: 10, keyIntensity: 2, rimIntensity: 1 } },
    snapshotProject() { counters.snapshots++; }, syncAllUI() {}, renderInspector() {},
    getActiveVideoSubject: () => subject,
    ensureEnvStageState: () => state,
    mediaStudio: media, engine: { ok: false }, gl: { deleteTexture() { counters.deleted++; } },
    renderLightProbeUI() { counters.ui++; },
    syncLiveCamDock() {},
    navigator: { mediaDevices: { async getUserMedia(constraints) { counters.permissions++; context.lastConstraints = constraints; return stream; } } },
    showToast: message => toasts.push(String(message)),
    setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
    fetch() { counters.provider++; throw new Error('No provider calls permitted'); },
    geminiStudio: {
      isConnected: () => false,
      callGemini() { counters.provider++; throw new Error('No Gemini calls permitted'); },
      canvasToBase64Jpeg: () => 'fixture-jpeg',
      log: message => logs.push(message), addChat: (_role, message) => chats.push(message)
    },
    localStorage: { getItem() { throw new Error('No persistence permitted'); }, setItem() { throw new Error('No persistence permitted'); } }
  });
  vm.runInContext(`${methods}\nglobalThis.studio = envStageStudio;`, context);
  const studio = context.studio;
  studio.createOrUpdateCaptureFromCanvas = (...args) => { captures.push(args); return {}; };
  studio.uploadCanvasPixelPerfect = () => { counters.uploads++; return { id: counters.uploads }; };
  studio.getActiveCapture = () => null;
  studio.loadDemoCapture = () => { counters.demoLoads++; };
  Object.assign(context.geminiStudio, vm.runInContext(`({${captureMethod}${matchMethod}})`, context));
  return { studio, media, context, document, counters, state, camera, track, stream, ctx, toasts, logs, chats, captures, mounted, timers,
    setSubject(value) { subject = value; }, getSubject: () => subject };
}

test('real webcamVideo is sampled instead of an invented demo source, without API or camera activation', () => {
  const h = harness();
  assert.equal(h.media.webcamEl, undefined);
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.ctx.source, h.camera);
  assert.equal(h.studio.getLiveLightState(1000).sourceKind, 'webcam');
  assert.equal(h.studio.lastProbe.valid, true);
  assert.equal(h.counters.paints, 0);
  assert.equal(h.counters.permissions, 0);
  assert.equal(h.counters.provider, 0);
});

test('actual Gemini frame capture uses the canonical webcam and preserves presenter mirroring', () => {
  const h = harness();
  h.getSubject().params.flipX = true;
  const captured = h.context.geminiStudio.captureLiveCameraCanvas();
  assert.equal(captured.width, 480);
  assert.equal(h.ctx.source, h.camera);
  assert.equal(h.ctx.drawFlipped, true);
  assert.equal(h.ctx.flipped, false);
  assert.equal(h.counters.permissions + h.counters.provider + h.counters.paints, 0);
});

test('actual Gemini frame capture respects selected uploadedMap footage over an active webcam', () => {
  const h = harness({ mode: 'footage' });
  const footage = video(pixels(() => [10, 100, 200]));
  h.media.uploadedMap.set('clip', { kind: 'video', el: footage });
  h.media.webcamActive = true;
  assert.ok(h.context.geminiStudio.captureLiveCameraCanvas());
  assert.equal(h.ctx.source, footage);
  assert.equal(h.counters.paints + h.counters.permissions + h.counters.provider, 0);
});

test('actual Gemini frame capture preserves an explicitly selected demo', () => {
  const h = harness({ mode: 'demo' });
  assert.ok(h.context.geminiStudio.captureLiveCameraCanvas());
  assert.equal(h.ctx.source, h.media.demoCanvas);
  assert.equal(h.counters.paints, 1);
  assert.equal(h.counters.permissions + h.counters.provider, 0);
});

for (const mode of ['webcam', 'footage', null]) test(`actual Gemini capture waits for ${mode || 'no source'} without silently painting demo`, () => {
  const h = harness({ mode });
  h.camera.readyState = 1;
  assert.equal(h.context.geminiStudio.captureLiveCameraCanvas(), null);
  assert.equal(h.counters.draws + h.counters.paints + h.counters.permissions + h.counters.provider, 0);
});

test('actual Gemini capture contains drawing failures and restores its canvas transform', () => {
  const h = harness();
  h.camera.drawError = true;
  h.getSubject().params.flipX = true;
  assert.equal(h.context.geminiStudio.captureLiveCameraCanvas(), null);
  assert.equal(h.ctx.flipped, false);
  assert.equal(h.counters.paints + h.counters.provider, 0);
});

test('deep light matching with an unavailable source neither loads a demo room nor requests a provider or camera', async () => {
  const h = harness();
  h.camera.readyState = 1;
  h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.lastWebcamLight = { summary: 'Previous unrelated result' };
  assert.equal(await h.context.geminiStudio.matchLightingFromWebcamWithGemini(), null);
  assert.equal(h.context.geminiStudio.lastWebcamLight, null);
  assert.equal(h.counters.demoLoads + h.counters.snapshots + h.counters.permissions + h.counters.provider, 0);
  assert.match(h.toasts.at(-1), /no readable frame/);
});

test('offline deep light matching returns an explicitly local selected-footage estimate without inventing Kelvin', async () => {
  const h = harness({ mode: 'footage' });
  const footage = video(pixels((x, y) => x < 20 && y < 20 ? [240, 200, 120] : [30, 30, 30]));
  h.media.uploadedMap.set('clip', { kind: 'video', el: footage });
  const result = await h.context.geminiStudio.matchLightingFromWebcamWithGemini();
  assert.equal(result.sourceKind, 'footage');
  assert.equal(result.measurement, 'local-pixel-heuristic');
  assert.equal(result.kelvin, null);
  assert.match(result.summary, /Uploaded footage: local pixel/);
  assert.equal(h.counters.permissions + h.counters.provider, 0);
  assert.equal(h.ctx.source, footage);
});

test('deep remote lighting failure keeps the current local estimate without retrying or exposing raw errors', async () => {
  const h = harness();
  h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.callGemini = async () => { h.counters.provider++; throw new Error('sensitive upstream diagnostic'); };
  const result = await h.context.geminiStudio.matchLightingFromWebcamWithGemini();
  assert.equal(result.measurement, 'local-pixel-heuristic');
  assert.equal(result.sourceKind, 'webcam');
  assert.equal(h.counters.provider, 1);
  assert.equal(h.counters.permissions, 0);
  assert.equal(h.logs.some(line => line.includes('sensitive upstream')), false);
});

test('deep light matching contains image encoding failure before making a provider request', async () => {
  const h = harness();
  h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.canvasToBase64Jpeg = () => { throw new Error('tainted image'); };
  const result = await h.context.geminiStudio.matchLightingFromWebcamWithGemini();
  assert.equal(result.measurement, 'local-pixel-heuristic');
  assert.equal(h.counters.provider, 0);
});

test('delayed lighting response is discarded when its selected source has changed', async () => {
  const h = harness();
  const before = JSON.stringify(h.context.project);
  h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.callGemini = async () => {
    h.counters.provider++;
    h.setSubject({ params: { sourceMode: 'footage', mediaId: 'missing' } });
    return { keyColor: '#ff0000', keyIntensity: 3 };
  };
  assert.equal(await h.context.geminiStudio.matchLightingFromWebcamWithGemini(), null);
  assert.equal(JSON.stringify(h.context.project), before);
  assert.equal(h.counters.snapshots + h.counters.permissions, 0);
  assert.match(h.logs.at(-1), /selected source changed/);
});

test('explicit demo remote lighting stays labeled as a bounded model estimate', async () => {
  const h = harness({ mode: 'demo' });
  h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.callGemini = async request => {
    h.counters.provider++;
    assert.match(request.prompt, /demo camera/);
    return { keyColor: '#ff0000', keyAzimuth: NaN, keyIntensity: Infinity, kelvin: 999999, summary: 'Warm estimate' };
  };
  const result = await h.context.geminiStudio.matchLightingFromWebcamWithGemini();
  assert.equal(result.sourceKind, 'demo');
  assert.equal(result.measurement, 'model-estimate');
  assert.equal(result.kelvin, 7500);
  assert.equal(h.context.project.lighting.keyAzimuth, 10);
  assert.equal(h.context.project.lighting.keyIntensity, 2);
  assert.match(h.chats.at(-1), /Demo camera lighting estimate/);
  assert.equal(h.counters.permissions, 0);
});

test('selected footage uses uploadedMap even if a webcam stream is active', () => {
  const h = harness({ mode: 'footage' });
  const footage = video(pixels(() => [180, 70, 30]));
  h.media.webcamActive = true;
  h.media.uploadedMap.set('clip', { kind: 'video', el: footage });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.ctx.source, footage);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'footage');
  assert.equal(h.counters.paints, 0);
});

test('uploaded still image can be measured once and held without duplicate pixel reads', () => {
  const h = harness({ mode: 'footage' });
  const image = { naturalWidth: 900, naturalHeight: 1600, complete: true, pixels: pixels() };
  h.media.uploadedMap.set('clip', { kind: 'image', el: image });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  h.studio.tickRealtimeLightMatcher(2000, 2);
  assert.equal(h.ctx.source, image);
  assert.equal(h.counters.reads, 1);
  assert.equal(h.studio.getLiveLightState(2000).status, 'held');
  assert.equal(h.studio.lastProbe.valid, true);
});

test('a selected undecoded webcam waits instead of silently falling back to demo', () => {
  const h = harness();
  h.camera.readyState = 1;
  h.media.demoActive = true;
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.counters.draws, 0);
  assert.equal(h.counters.paints, 0);
  assert.equal(h.studio.getLiveLightState().status, 'waiting');
  assert.equal(h.studio.getLiveLightState().sourceKind, 'webcam');
});

test('missing selected footage is a waiting state, not a crash or fabricated demo', () => {
  const h = harness({ mode: 'footage' });
  assert.doesNotThrow(() => h.studio.tickRealtimeLightMatcher(1000, 1));
  assert.equal(h.studio.getLiveLightState().status, 'waiting');
  assert.equal(h.counters.draws, 0);
  assert.equal(h.counters.paints, 0);
});

test('an explicitly selected demo is identified as demo and requires no camera permission', () => {
  const h = harness({ mode: 'demo' });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.counters.paints, 1);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'demo');
  assert.match(h.studio.lastProbe.sourceLabel, /Demo camera.*local pixel estimate/);
  assert.equal(h.counters.permissions, 0);
});

test('no selected source never silently activates a camera or demo', () => {
  const h = harness({ mode: null });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'none');
  assert.equal(h.counters.draws + h.counters.paints + h.counters.permissions, 0);
});

for (const invalid of ['zero-size', 'ended-track', 'disabled-track', 'muted-track']) test(`${invalid} webcam cannot be sampled`, () => {
  const h = harness();
  if (invalid === 'zero-size') h.camera.videoWidth = 0;
  if (invalid === 'ended-track') h.track.readyState = 'ended';
  if (invalid === 'disabled-track') h.track.enabled = false;
  if (invalid === 'muted-track') h.track.muted = true;
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.counters.draws, 0);
  assert.equal(h.studio.getLiveLightState().status, 'waiting');
});

test('live-light metadata is frozen, bounded, and contains no raw image or DOM references', () => {
  const h = harness();
  h.studio.tickRealtimeLightMatcher(1000, 1);
  const snapshot = h.studio.getLiveLightState(1250);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(snapshot.ageMs, 250);
  assert.equal(snapshot.measurement, 'local-pixel-heuristic');
  assert.deepEqual(Object.keys(snapshot).sort(), ['status', 'sourceKind', 'label', 'sampledAtMs', 'ageMs', 'confidence', 'width', 'height', 'measurement'].sort());
  h.studio.setLiveLightState({ status: 'bad', sourceKind: 'bad', confidence: Infinity, width: -10, height: Infinity, label: 'x\n<script>'.repeat(100) });
  const safe = h.studio.getLiveLightState(NaN);
  assert.equal(safe.status, 'live');
  assert.equal(safe.width, 0);
  assert.ok(Number.isFinite(safe.height));
  assert.ok(safe.label.length <= 120 && !safe.label.includes('\n'));
});

test('black frames remain dark and low confidence instead of receiving bright fallback percentiles', () => {
  const h = harness({ data: pixels(() => [0, 0, 0]) });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.studio.lastProbe.keyIntensity, 0.45);
  assert.equal(h.studio.lastProbe.ambientIntensity, 0.25);
  assert.equal(h.studio.lastProbe.contrastRatio, 1);
  assert.equal(h.studio.getLiveLightState().confidence, 0);
  assert.match(h.studio.lastProbe.sourceLabel, /low directional confidence/);
});

test('direction follows a measured bright region and the presenter mirror transform', () => {
  const frame = pixels((x, y) => x < 15 && y < 25 ? [250, 220, 170] : [25, 25, 25]);
  const a = harness({ data: frame });
  a.studio.tickRealtimeLightMatcher(1000, 1);
  assert.ok(a.studio.lastProbe.keyAzimuth < -20);
  const b = harness({ data: frame });
  b.getSubject().params.flipX = true;
  b.studio.tickRealtimeLightMatcher(1000, 1);
  assert.ok(b.studio.lastProbe.keyAzimuth > 20);
  assert.ok(Math.abs(a.studio.lastProbe.keyAzimuth + b.studio.lastProbe.keyAzimuth) < 1e-8);
  assert.ok(b.studio.getLiveLightState().confidence > 0.5);
});

test('malformed grading and lighting inputs cannot produce non-finite renderer values', () => {
  const h = harness();
  h.state.yaw = Infinity;
  h.studio.analyzeSourcePixels(h.camera, 'Captured test', false, { exposure: NaN, temp: Infinity, tint: -Infinity, saturation: 'invalid' });
  const safe = h.studio.sanitizeLightProbe({ ...h.studio.lastProbe, keyAzimuth: NaN, ambientSky: [Infinity, -100, 'x'],
    accentPos: null, keyColor: 'url(https://invalid.example)', rimUV: [NaN] });
  for (const value of Object.values(safe)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    if (Array.isArray(value)) assert.ok(value.every(Number.isFinite));
  }
  assert.match(safe.keyColor, /^#[0-9a-f]{6}$/);
  assert.equal(safe.ambientSky[1], 0);
  assert.equal(safe.accentPos.length, 3);
  assert.equal(safe.rimUV.length, 2);
});

test('smoothing is elapsed-time based and consistent across sample rates', () => {
  const h = harness();
  const initial = h.studio.sanitizeLightProbe({ valid: true, keyIntensity: 1 });
  const target = { ...initial, keyIntensity: 3 };
  h.studio.lastProbe = { ...initial };
  h.studio.applyLightProbeTarget(target, true, 400);
  const single = h.studio.lastProbe.keyIntensity;
  h.studio.lastProbe = { ...initial };
  for (let i = 0; i < 4; i++) h.studio.applyLightProbeTarget(target, true, 100);
  assert.ok(Math.abs(single - h.studio.lastProbe.keyIntensity) < 1e-10);
  assert.ok(single > 1 && single < 3);
});

test('azimuth smoothing takes the short route across the angle wrap', () => {
  const h = harness();
  h.studio.lastProbe = h.studio.sanitizeLightProbe({ valid: true, keyAzimuth: 179 });
  h.studio.applyLightProbeTarget({ ...h.studio.lastProbe, keyAzimuth: -179 }, true, 100);
  assert.ok(Math.abs(h.studio.lastProbe.keyAzimuth) > 178);
});

test('changing the source resets smoothing rather than blending with unrelated old pixels', () => {
  const h = harness({ data: pixels(() => [0, 0, 0]) });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  h.setSubject({ params: { sourceMode: 'footage', mediaId: 'clip' } });
  h.media.uploadedMap.set('clip', { kind: 'video', el: video(pixels(() => [255, 255, 255])) });
  h.studio.tickRealtimeLightMatcher(1100, 1.1);
  assert.ok(Math.abs(h.studio.lastProbe.keyIntensity - 3.6) < 1e-10);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'footage');
});

test('cadence is capped and repeated decoded frames avoid expensive pixel reads', () => {
  const h = harness();
  h.studio.tickRealtimeLightMatcher(1000, 1);
  h.camera.currentTime = 1.02;
  h.studio.tickRealtimeLightMatcher(1040, 1.04);
  assert.equal(h.counters.reads, 1);
  h.studio.tickRealtimeLightMatcher(1090, 1.09);
  assert.equal(h.counters.reads, 2);
  h.studio.tickRealtimeLightMatcher(1200, 1.2);
  assert.equal(h.counters.reads, 2);
  assert.equal(h.studio.getLiveLightState().status, 'held');
});

test('a stalled webcam becomes waiting and cannot make the same stale frame fresh again', () => {
  const h = harness();
  h.studio.tickRealtimeLightMatcher(1000, 1);
  h.studio.tickRealtimeLightMatcher(2600, 2.6);
  assert.equal(h.studio.lastProbe.valid, false);
  h.studio.tickRealtimeLightMatcher(2800, 2.8);
  assert.equal(h.studio.getLiveLightState().status, 'waiting');
  assert.equal(h.studio.lastProbe.valid, false);
  assert.equal(h.counters.reads, 1);
  h.camera.currentTime = 3;
  h.studio.tickRealtimeLightMatcher(3000, 3);
  assert.equal(h.studio.getLiveLightState().status, 'live');
  assert.equal(h.counters.reads, 2);
});

test('temporarily unreadable webcam holds briefly and expires instead of switching to demo', () => {
  const h = harness();
  h.studio.tickRealtimeLightMatcher(1000, 1);
  h.camera.readyState = 1;
  h.studio.tickRealtimeLightMatcher(1200, 1.2);
  assert.equal(h.studio.lastProbe.valid, true);
  assert.match(h.studio.getLiveLightState().label, /holding last local estimate/);
  h.studio.tickRealtimeLightMatcher(2600, 2.6);
  assert.equal(h.studio.lastProbe.valid, false);
  assert.equal(h.counters.paints, 0);
});

test('tainted canvas errors are contained, do not upload stale textures, and throttle retries', () => {
  const h = harness();
  h.camera.tainted = true;
  h.context.engine.ok = true;
  h.state.iblReflections = true;
  assert.doesNotThrow(() => h.studio.tickRealtimeLightMatcher(1000, 1));
  assert.equal(h.studio.getLiveLightState().status, 'unreadable');
  assert.equal(h.studio.lastProbe.valid, false);
  assert.equal(h.counters.uploads, 0);
  h.camera.currentTime = 1.2;
  h.studio.tickRealtimeLightMatcher(1200, 1.2);
  assert.equal(h.counters.reads, 1);
  h.camera.tainted = false;
  h.studio.tickRealtimeLightMatcher(2100, 2.1);
  assert.equal(h.studio.lastProbe.valid, true);
  assert.equal(h.counters.uploads, 1);
  assert.doesNotMatch(h.studio.getLiveLightState().label, /SecurityError/);
});

for (const paused of ['hidden', 'zero-strength', 'off']) test(`${paused} matcher avoids pixel work and remote requests`, () => {
  const h = harness();
  if (paused === 'hidden') h.document.hidden = true;
  if (paused === 'zero-strength') h.state.lightMatchStrength = 0;
  if (paused === 'off') h.state.lightMatchMode = 'off';
  h.studio.tickRealtimeLightMatcher(1000, 1);
  assert.equal(h.counters.draws + h.counters.reads + h.counters.provider + h.counters.permissions, 0);
  assert.equal(h.studio.getLiveLightState().status, paused === 'off' ? 'idle' : 'paused');
});

test('real-time IBL uses only a valid measured source and discards textures on source change', () => {
  const h = harness();
  h.context.engine.ok = true;
  h.state.iblReflections = true;
  h.studio.tickRealtimeLightMatcher(1000, 1);
  const texture = h.studio.realtimeEnvTex;
  assert.equal(h.studio.getActiveIBLTexture(), texture);
  h.setSubject({ params: { sourceMode: 'footage', mediaId: 'missing' } });
  h.studio.tickRealtimeLightMatcher(1100, 1.1);
  assert.equal(h.counters.deleted, 1);
  assert.equal(h.studio.getActiveIBLTexture(), null);
});

test('captured environment light analysis remains available and identified as local', () => {
  const h = harness();
  const source = { width: 1920, height: 1080, pixels: pixels() };
  h.studio.getActiveCapture = () => ({ name: 'Room', canvases: { main: source } });
  h.studio.analyzeCapturedEnvironment(true);
  assert.equal(h.ctx.source, source);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'captured');
  assert.match(h.studio.lastProbe.sourceLabel, /Captured: Room.*local pixel estimate/);
  assert.equal(h.counters.provider, 0);
});

test('returning from captured lighting resamples the webcam even at the same frame time', () => {
  const h = harness({ data: pixels(() => [255, 255, 255]) });
  h.studio.tickRealtimeLightMatcher(1000, 1);
  const dark = { width: 640, height: 360, pixels: pixels(() => [0, 0, 0]) };
  h.studio.analyzeSourcePixels(dark, 'Captured room', false, null, { sourceKind: 'captured', nowMs: 1050 });
  assert.equal(h.studio.lastProbe.keyIntensity, 0.45);
  h.studio.tickRealtimeLightMatcher(1100, 1.1);
  assert.equal(h.studio.getLiveLightState().sourceKind, 'webcam');
  assert.ok(h.studio.lastProbe.keyIntensity > 3.5);
});

test('explicit capture uses the active canonical webcamVideo without another permission prompt', async () => {
  const h = harness();
  assert.equal(await h.studio.captureFromLiveCamera(false), true);
  assert.equal(h.captures.length, 1);
  assert.equal(h.captures[0][0], h.camera);
  assert.equal(h.counters.permissions, 0);
  assert.equal(h.counters.provider, 0);
});

test('explicit capture initializes the canonical mounted video and requests video only', async () => {
  const h = harness({ mode: null });
  h.media.webcamVideo = null;
  assert.equal(await h.studio.captureFromLiveCamera(false), true);
  assert.equal(h.counters.permissions, 1);
  assert.equal(h.context.lastConstraints.audio, false);
  assert.equal(h.media.webcamEl, undefined);
  assert.equal(h.mounted.length, 1);
  assert.equal(h.media.webcamVideo, h.mounted[0]);
  assert.equal(h.captures[0][0], h.media.webcamVideo);
  assert.equal(h.counters.provider, 0);
});

test('denied explicit capture does not manufacture a replacement room or expose the error', async () => {
  const h = harness({ mode: null });
  h.context.navigator.mediaDevices.getUserMedia = async () => { throw new Error('private hardware/device information'); };
  assert.equal(await h.studio.captureFromLiveCamera(false), false);
  assert.equal(h.captures.length, 0);
  assert.equal(h.counters.paints, 0);
  assert.doesNotMatch(h.toasts.join(' '), /private hardware/);
});

test('camera stream that never produces a frame is stopped and no capture is reported', async () => {
  const h = harness({ mode: null });
  h.media.waitForVideoFrame = async () => false;
  assert.equal(await h.studio.captureFromLiveCamera(false), false);
  assert.equal(h.counters.stopped, 1);
  assert.equal(h.media.webcamActive, false);
  assert.equal(h.media.webcamStream, null);
  assert.equal(h.captures.length, 0);
});

test('camera setup exception stops the newly opened stream and releases its reference', async () => {
  const h = harness({ mode: null });
  h.media.waitForVideoFrame = async () => { throw new Error('frame setup failed'); };
  assert.equal(await h.studio.captureFromLiveCamera(false), false);
  assert.equal(h.counters.stopped, 1);
  assert.equal(h.media.webcamStream, null);
  assert.equal(h.media.webcamVideo.srcObject, null);
  assert.equal(h.captures.length, 0);
});

test('timer capture rechecks frame availability before recording a reference', async () => {
  const h = harness();
  await h.studio.captureFromLiveCamera(true);
  assert.equal(h.captures.length, 0);
  assert.equal(h.timers.length, 3);
  h.camera.readyState = 0;
  h.timers.at(-1).fn();
  assert.equal(h.captures.length, 0);
  assert.match(h.toasts.at(-1), /no reference was captured/);
});
