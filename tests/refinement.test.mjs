import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const twoStart = html.indexOf('    const twoFrameSetStudio = {');
const twoEnd = html.indexOf('    const setDirector = {', twoStart);
const gemStart = html.indexOf('      async runGeminiVisionMatch(');
const gemEnd = html.indexOf('      // 4C.', gemStart);
assert.ok(twoStart > 0 && twoEnd > twoStart && gemStart > 0 && gemEnd > gemStart);

function pixels(rgb, alpha = 255) {
  const out = new Uint8ClampedArray(96 * 54 * 4);
  const values = Array.isArray(rgb) ? rgb : [rgb, rgb, rgb];
  for (let i = 0; i < out.length; i += 4) {
    out[i] = values[0]; out[i + 1] = values[1]; out[i + 2] = values[2]; out[i + 3] = alpha;
  }
  return out;
}

function harness({ reference = 200, render, renderer = true, connected = false, response,
  missingReference = false, pixelFailure = false, alpha = 255 } = {}) {
  const env = { exposure: 1, contrast: 1, saturation: 1, temp: 0, width: 11, height: 6, depth: 10 };
  const project = {
    camera: { fov: 55, dist: 7.2, yaw: 19, pitch: -8, roll: 2, target: [1, 2, -3] },
    lighting: { keyAzimuth: 35, keyColor: '#ffeedd', rimColor: '#aabbcc' },
    post: { dofStrength: 0.32, focusDist: 7.1, focusRange: 1.8, autoFocus: false },
    objects: [{ id: 'presenter', type: 'video_subject', name: 'Presenter', pos: [0, 0, 0] },
      { id: 'custom-sofa', type: 'captured_prop', name: 'My edited sofa', pos: [2, 0, -1], scale: [1.3, 1, 1] }]
  };
  const ref = missingReference ? null : { width: 96, height: 54, pixels: () => pixels(reference) };
  const stage = { width: 96, height: 54, pixels: () => pixels(render ? render(env, project) : env.exposure * 100, alpha) };
  const cap = missingReference ? null : { id: 'existing-room', rawMain: ref, canvases: { main: ref } };
  const counts = { builds: 0, requests: 0, renders: 0, snapshots: 0 };
  const messages = [];
  const savedStates = [];
  const context = vm.createContext({
    AbortController, setTimeout, clearTimeout, Uint8ClampedArray, console,
    currentTime: 2.5, activeInspectorTab: 'none', camManualOverride: false,
    project, canvas: stage, engine: { ok: renderer }, geminiTransport: { activeController: null },
    clamp: (v, min, max) => Math.min(max, Math.max(min, v)),
    ensureEnvStageState: () => env,
    renderFrame: () => { counts.renders++; },
    snapshotProject: () => { counts.snapshots++; savedStates.push(structuredClone({ project, env })); },
    renderEnvStageControls() {}, updateCamDirtyBadge() {}, renderInspector() {}, syncAllUI() {},
    showToast: message => messages.push(String(message)),
    document: {
      getElementById: () => null,
      createElement: tag => {
        assert.equal(tag, 'canvas');
        let source;
        return { width: 0, height: 0, getContext: () => ({
          clearRect() {},
          drawImage(value) { source = value; },
          getImageData() {
            if (pixelFailure) throw new Error('Pixel access denied');
            return { data: source.pixels() };
          }
        }) };
      }
    },
    envStageStudio: {
      getActiveCapture: () => cap,
      makeThumbDataUrl: () => JSON.stringify({ exposure: env.exposure, fov: project.camera.fov }),
      loadDemoCapture: () => { throw new Error('Refinement must not load a demo'); }
    }
  });
  vm.runInContext(`${html.slice(twoStart, twoEnd)}
    const geminiStudio = { ${html.slice(gemStart, gemEnd)} };
    globalThis.two = twoFrameSetStudio;
    globalThis.studio = geminiStudio;
  `, context);
  const two = context.two, studio = context.studio;
  two.frameA = ref;
  two.frameB = ref;
  studio.iterRunning = false;
  studio.log = message => messages.push(String(message));
  studio.addChat = (_role, message) => messages.push(String(message));
  studio.isConnected = () => connected;
  studio.canvasToBase64Jpeg = (source, size) => { assert.ok(source); assert.equal(size, 512); return 'jpeg-fixture'; };
  studio.callGemini = async request => {
    counts.requests++;
    assert.equal(request.images.length, 2);
    assert.equal(request.timeoutMs, 14000);
    return response ? response(request, { context, env, project, two, studio }) : { exposureDelta: 0.2 };
  };
  studio.analyzeTwoFrameSetWithGemini = async () => { counts.builds++; };
  return { two, studio, context, env, project, cap, counts, messages, savedStates, stage,
    setConnected(value) { connected = value; } };
}

test('real pixel metric reports exact RGB error for identical and known-difference images', () => {
  const same = harness({ reference: 100 });
  const measured = same.two.computePixelMatchMetrics(same.cap);
  assert.equal(measured.measured, true);
  assert.equal(measured.mae, 0);
  assert.equal(measured.pct, 100);
  assert.equal(measured.samples, 96 * 54);
  const different = harness({ reference: 200 });
  const diff = different.two.computePixelMatchMetrics(different.cap);
  assert.ok(Math.abs(diff.mae - 100 / 255) < 1e-12);
  assert.ok(Math.abs(diff.pct - (1 - 100 / 255) * 100) < 1e-10);
});

for (const [label, settings, reason] of [
  ['missing reference', { missingReference: true }, 'missing_reference'],
  ['missing WebGL', { renderer: false }, 'renderer_unavailable'],
  ['pixel access failure', { pixelFailure: true }, 'pixel_access_unavailable'],
  ['empty render buffer', { alpha: 0 }, 'incomplete_frame']
]) test(`${label} is unmeasured and never returns the old invented 92%`, async () => {
  const h = harness(settings);
  const before = structuredClone({ project: h.project, env: h.env });
  const metric = h.two.computePixelMatchMetrics(h.cap);
  assert.equal(metric.measured, false);
  assert.equal(metric.pct, null);
  assert.equal(metric.mae, null);
  assert.equal(metric.reason, reason);
  const result = await h.two.runIterativePixelMatch(4, { delayMs: 0, silent: true });
  assert.equal(result.measured, false);
  assert.equal(h.two.lastMatchPct, null);
  assert.equal(h.two.isMatching, false);
  assert.equal(h.two.matchPromise, null);
  assert.deepEqual({ project: h.project, env: h.env }, before);
});

test('a one-pass local refinement is awaited, changes grading and preserves calibrated optics and objects', async () => {
  const h = harness();
  const originalCamera = structuredClone(h.project.camera);
  const originalPost = structuredClone(h.project.post);
  const originalObjects = structuredClone(h.project.objects);
  const task = h.two.runIterativePixelMatch(1, { delayMs: 0, silent: true });
  assert.equal(typeof task.then, 'function');
  assert.equal(h.two.isMatching, true);
  const result = await task;
  assert.equal(result.passes, 1);
  assert.equal(result.history[0].accepted, true);
  assert.ok(result.finalMae < result.initialMae);
  assert.ok(h.env.exposure > 1);
  assert.equal(h.counts.snapshots, 1);
  assert.deepEqual(h.project.camera, originalCamera);
  assert.deepEqual(h.project.post, originalPost);
  assert.deepEqual(h.project.objects, originalObjects);
  assert.equal(h.two.isMatching, false);
});

test('local worsening proposals restore every changed field and stop after two failures', async () => {
  const h = harness({ reference: 230, render: env => 200 - (env.exposure - 1) * 100 });
  const original = structuredClone({ env: h.env, project: h.project });
  const result = await h.two.runIterativePixelMatch(6, { delayMs: 0, silent: true });
  assert.equal(result.status, 'stalled');
  assert.equal(result.passes, 2);
  assert.equal(result.finalMae, result.initialMae);
  assert.ok(result.history.every(entry => !entry.accepted));
  assert.deepEqual({ env: h.env, project: h.project }, original);
});

test('local passes have a six-pass ceiling and accepted error never increases', async () => {
  const h = harness({ reference: 240, render: env => 100 + (env.exposure - 1) * 10 });
  const result = await h.two.runIterativePixelMatch(1000, { delayMs: 0, silent: true });
  assert.ok(result.passes <= 6);
  let previous = result.initialMae;
  for (const entry of result.history) { assert.ok(entry.mae <= previous); previous = entry.mae; }
  assert.ok(result.finalMae <= result.initialMae);
});

test('local cancellation resolves promptly and applies no delayed candidate', async () => {
  const h = harness();
  const controller = new AbortController();
  const task = h.two.runIterativePixelMatch(6, { delayMs: 200, signal: controller.signal, silent: true });
  await Promise.resolve();
  controller.abort();
  const result = await task;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.passes, 0);
  assert.equal(h.env.exposure, 1);
  assert.equal(h.counts.snapshots, 0);
  assert.equal(h.two.matchController, null);
});

test('repeat local calls share the current promise instead of overlapping mutations', async () => {
  const h = harness();
  const first = h.two.runIterativePixelMatch(2, { delayMs: 0, silent: true });
  const second = h.two.runIterativePixelMatch(6, { delayMs: 0, silent: true });
  assert.equal(first, second);
  await first;
  assert.equal(h.counts.snapshots, 1);
});

test('a user edit during a local wait invalidates the run without rolling back that edit', async () => {
  const h = harness();
  const task = h.two.runIterativePixelMatch(3, { delayMs: 20, silent: true });
  await Promise.resolve();
  h.project.objects[1].pos[0] = 4;
  const result = await task;
  assert.equal(result.status, 'stale');
  assert.equal(result.pct, null);
  assert.equal(h.project.objects[1].pos[0], 4);
  assert.equal(h.env.exposure, 1);
});

test('replacing references during refinement clears the old score even after cancellation settles', async () => {
  const h = harness();
  const task = h.two.runIterativePixelMatch(3, { delayMs: 30, silent: true });
  await Promise.resolve();
  h.two.setReferenceFrames(h.two.frameA, h.two.frameA, { source: 'photo' });
  const result = await task;
  assert.equal(result.status, 'stale');
  assert.equal(result.pct, null);
  assert.equal(h.two.lastMatchPct, null);
  assert.equal(h.env.exposure, 1);
});

test('cancellation between passes retains only the last accepted state without a delayed mutation', async () => {
  const h = harness();
  const controller = new AbortController();
  const update = h.two.updateMatchBadges;
  let stateAtCancellation;
  h.two.updateMatchBadges = function (pct, pass) {
    update.call(this, pct, pass);
    if (pass?.includes('Pass 1/')) {
      stateAtCancellation = structuredClone({ env: h.env, project: h.project });
      controller.abort();
    }
  };
  const result = await h.two.runIterativePixelMatch(6, { delayMs: 0, signal: controller.signal, silent: true });
  assert.equal(result.status, 'cancelled');
  assert.equal(result.passes, 1);
  assert.equal(result.history[0].accepted, true);
  assert.deepEqual({ env: h.env, project: h.project }, stateAtCancellation);
});

test('a pre-cancelled explicit build cannot change scene or create an undo checkpoint', async () => {
  const h = harness();
  const controller = new AbortController(); controller.abort();
  const before = structuredClone({ env: h.env, project: h.project });
  const result = await h.two.build3DSetFromTwoFrames('Cancelled build', { signal: controller.signal });
  assert.equal(result.status, 'cancelled');
  assert.equal(h.counts.snapshots, 0);
  assert.deepEqual({ env: h.env, project: h.project }, before);
});

test('proposal application allows only finite bounded optical/light/color deltas', () => {
  const h = harness();
  const before = JSON.stringify(h.two.captureRefinementState());
  assert.equal(h.two.applyRefinementProposal({ exposureDelta: NaN, fovDelta: Infinity, keyColor: 'url(https://x)' }), false);
  assert.equal(JSON.stringify(h.two.captureRefinementState()), before);
  h.two.applyRefinementProposal({ fovDelta: 999, distDelta: -999, focusDistDelta: 999,
    dofStrengthDelta: 999, focusRangeDelta: -999, removeObjects: ['sofa'] });
  assert.equal(h.project.camera.fov, 61);
  assert.equal(h.project.camera.dist, 6);
  assert.equal(h.project.post.focusDist, 8.1);
  assert.ok(Math.abs(h.project.post.dofStrength - 0.42) < 1e-12);
  assert.equal(h.project.post.focusRange, 0.8);
  assert.equal(h.project.objects.length, 2);
});

test('Gemini refinement keeps the current edited set and measures rather than trusts a model score', async () => {
  const h = harness({ connected: true, response: () => ({ exposureDelta: 0.2, matchScore: 99 }) });
  const objects = structuredClone(h.project.objects);
  const result = await h.studio.runIterativeGeminiReconstruction(1);
  assert.equal(h.counts.builds, 0);
  assert.equal(h.counts.requests, 1);
  assert.equal(result.history[0].accepted, true);
  assert.ok(result.finalMae < result.initialMae);
  assert.notEqual(result.pct, 99);
  assert.deepEqual(h.project.objects, objects);
  assert.equal(h.studio.iterHistory[0].score, null);
  assert.equal(h.studio.iterHistory.at(-1).score, result.pct);
  assert.equal(JSON.parse(h.studio.iterHistory.at(-1).thumb).exposure, h.env.exposure);
});

test('Gemini vision matching preserves an accepted calibrated FOV and other pose values', async () => {
  const h = harness({ connected: true, reference: 148,
    render: (_env, project) => 128 + (project.camera.fov - 55) * 4,
    response: () => ({ fovDelta: 5 }) });
  const beforePose = structuredClone(h.project.camera);
  const result = await h.studio.runGeminiVisionMatch();
  assert.equal(result.history[0].accepted, true);
  assert.equal(result.finalMae, 0);
  assert.equal(h.project.camera.fov, 60);
  assert.equal(h.project.camera.yaw, beforePose.yaw);
  assert.equal(h.project.camera.pitch, beforePose.pitch);
  assert.deepEqual(h.project.camera.target, beforePose.target);
  assert.equal(h.project.post.dofStrength, 0.32);
});

test('a worse model proposal restores optics, colors and grading together', async () => {
  const h = harness({ connected: true, response: () => ({ exposureDelta: -0.2, fovDelta: 5,
    keyColor: '#abcdef', rimColor: '#fedcba', dofStrengthDelta: 0.1, focusDistDelta: -1 }) });
  const before = structuredClone({ env: h.env, project: h.project });
  const result = await h.studio.runIterativeGeminiReconstruction(1);
  assert.equal(result.history[0].accepted, false);
  assert.equal(result.finalMae, result.initialMae);
  assert.deepEqual({ env: h.env, project: h.project }, before);
});

test('remote failure falls back to awaited local refinement and never retries that provider in the run', async () => {
  const h = harness({ connected: true, response: () => { throw new Error('Quota exhausted'); } });
  const result = await h.studio.runIterativeGeminiReconstruction(3);
  assert.equal(h.counts.requests, 1);
  assert.equal(result.remoteRequests, 1);
  assert.ok(result.finalMae < result.initialMae);
  assert.ok(result.history.every(entry => entry.source === 'local'));
  assert.equal(JSON.parse(result.history.at(-1).thumb).exposure, h.env.exposure);
});

test('remote passes are capped at three even when six passes are requested', async () => {
  const h = harness({ connected: true, reference: 240, response: () => ({ exposureDelta: 0.02 }) });
  const result = await h.studio.runIterativeGeminiReconstruction(1000);
  assert.equal(h.counts.requests, 3);
  assert.ok(result.passes <= 6);
  assert.ok(result.finalMae <= result.initialMae);
});

test('local-only iteration never sends images and never rebuilds the current set', async () => {
  const h = harness();
  const result = await h.studio.runIterativeGeminiReconstruction(2);
  assert.equal(h.counts.requests, 0);
  assert.equal(h.counts.builds, 0);
  assert.ok(result.finalMae < result.initialMae);
});

test('unavailable renderer prevents remote image upload and reports no similarity', async () => {
  const h = harness({ renderer: false, connected: true });
  const result = await h.studio.runGeminiVisionMatch();
  assert.equal(h.counts.requests, 0);
  assert.equal(result.measured, false);
  assert.equal(result.pct, null);
  assert.equal(h.env.exposure, 1);
});

for (const [label, connected, options] of [
  ['local current-set refinement', false, {}],
  ['remote current-set refinement', true, {}],
  ['an explicit rebuild', true, { rebuild: true }]
]) test(`missing WebGL with selected frames and no capture blocks ${label} before any scene bootstrap`, async () => {
  const h = harness({ renderer: false, connected });
  h.context.envStageStudio.getActiveCapture = () => null;
  h.context.activeInspectorTab = 'studio';
  h.two.build3DSetFromTwoFrames = async () => {
    h.counts.builds++;
    h.env.width = 99;
    h.project.objects.push({ id: 'unexpected-bootstrap', type: 'captured_prop' });
    h.context.activeInspectorTab = 'object';
  };
  const original = structuredClone({ project: h.project, env: h.env });
  const frameA = h.two.frameA, frameB = h.two.frameB;
  const result = await h.studio.runIterativeGeminiReconstruction(3, 'Selected demo frames', options);
  assert.equal(result.status, 'unmeasured');
  assert.equal(result.reason, 'renderer_unavailable');
  assert.equal(result.measured, false);
  assert.equal(result.pct, null);
  assert.equal(result.initialMae, null);
  assert.equal(result.finalMae, null);
  assert.equal(result.passes, 0);
  assert.equal(result.remoteRequests, 0);
  assert.equal(h.counts.builds, 0);
  assert.equal(h.counts.requests, 0);
  assert.equal(h.counts.snapshots, 0);
  assert.equal(h.counts.renders, 0);
  assert.deepEqual({ project: h.project, env: h.env }, original);
  assert.equal(h.two.frameA, frameA);
  assert.equal(h.two.frameB, frameB);
  assert.equal(h.context.activeInspectorTab, 'studio');
  assert.equal(h.studio.iterRunning, false);
  assert.equal(h.studio.iterController == null, true);
  assert.equal(h.two.isMatching, false);
  assert.match(h.messages.join(' '), /WebGL2 renderer is required/);
  assert.match(h.messages.join(' '), /scene is unchanged/);
});

test('an explicit rebuild option invokes architecture; ordinary refine-only matching does not', async () => {
  const h = harness({ connected: true });
  await h.studio.runIterativeGeminiReconstruction(1, 'New frames', { rebuild: true });
  assert.equal(h.counts.builds, 1);
  await h.studio.runGeminiVisionMatch({ rebuild: true });
  assert.equal(h.counts.builds, 1);
});

test('cancelling a pending comparison aborts its own transport and cannot apply a late answer', async () => {
  let resolveRemote, started;
  const entered = new Promise(resolve => { started = resolve; });
  const remote = new Promise(resolve => { resolveRemote = resolve; });
  const h = harness({ connected: true, response: (_request, { context }) => {
    context.geminiTransport.activeController = new AbortController();
    started();
    return remote;
  } });
  const controller = new AbortController();
  const task = h.studio.runIterativeGeminiReconstruction(3, '', { signal: controller.signal });
  await entered;
  controller.abort();
  const result = await task;
  assert.equal(result.status, 'cancelled');
  assert.equal(h.context.geminiTransport.activeController.signal.aborted, true);
  assert.equal(h.studio.iterRunning, false);
  resolveRemote({ exposureDelta: 0.2 });
  await Promise.resolve();
  assert.equal(h.env.exposure, 1);
  assert.equal(h.counts.requests, 1);
});

test('cancelling a comparison does not abort a pre-existing unrelated transport controller', async () => {
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  const h = harness({ connected: true, response: () => { started(); return new Promise(() => {}); } });
  const unrelated = new AbortController();
  h.context.geminiTransport.activeController = unrelated;
  const task = h.studio.runIterativeGeminiReconstruction(1);
  await entered;
  h.studio.iterController.abort();
  await task;
  assert.equal(unrelated.signal.aborted, false);
});

test('a scene edit while Gemini responds discards the stale proposal and preserves the user edit', async () => {
  let resolveRemote, started;
  const entered = new Promise(resolve => { started = resolve; });
  const h = harness({ connected: true, response: () => {
    started();
    return new Promise(resolve => { resolveRemote = resolve; });
  } });
  const task = h.studio.runIterativeGeminiReconstruction(3);
  await entered;
  h.project.objects[1].pos[0] = 4.5;
  resolveRemote({ exposureDelta: 0.2 });
  const result = await task;
  assert.equal(result.status, 'stale');
  assert.equal(result.pct, null);
  assert.equal(h.project.objects[1].pos[0], 4.5);
  assert.equal(h.env.exposure, 1);
});

test('revoked consent after a pending answer discards remote edits and permits only local refinement', async () => {
  const h = harness({ connected: true, response: (_request, { studio }) => {
    studio.isConnected = () => false;
    return { fovDelta: 6, keyColor: '#abcdef' };
  } });
  const result = await h.studio.runIterativeGeminiReconstruction(2);
  assert.equal(h.counts.requests, 1);
  assert.equal(h.project.camera.fov, 55);
  assert.equal(h.project.lighting.keyColor, '#ffeedd');
  assert.ok(result.history.every(entry => entry.source === 'local'));
});
