import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const toolsSource = await readFile(new URL('../stage3d-video-tools.js', import.meta.url), 'utf8');
const executeStart = html.indexOf('      async executePrompt(rawPrompt, allowGemini = true) {');
const executeEnd = html.indexOf('\n      }\n    };', executeStart) + '\n      }'.length;
const executeSource = html.slice(executeStart, executeEnd);
const directStart = html.indexOf('      async directSetWithGemini(promptText) {');
const directEnd = html.indexOf('\n      // 6. Gemini Real-Time Render Polish', directStart);
const directSource = html.slice(directStart, directEnd);
const calibrationStart = html.indexOf('    const cameraCalibrationStudio = {');
const calibrationEnd = html.indexOf('\n    // -------------------------------------------------------------------------', calibrationStart);
const calibrationSource = html.slice(calibrationStart, calibrationEnd);
assert.ok(executeStart > 0 && directStart > 0 && calibrationStart > 0);

function object(id, name, type = 'box') {
  return { id, name, type, pos: [1, 0, -1], rot: [0, 0, 0], scale: [1, 1, 1], material: { color: '#224466' }, params: {} };
}
const clone = value => JSON.parse(JSON.stringify(value));

function harness({ plan = {}, connected = true, capture = true, objects } = {}) {
  const calls = { remote: 0, snapshots: 0, syncs: 0, renders: 0, demos: 0, adds: 0, art: 0, camera: 0, virtual: 0, stopCamera: 0, matches: 0 };
  const logs = [], toasts = [], chats = [];
  let renderPixelError = false;
  let referenceFlat = false;
  const reference = { reference: true };
  let sampled;
  const ctx = {
    drawImage(source) { sampled = source; }, clearRect() {},
    getImageData(_x, _y, width, height) {
      if (!sampled?.reference && renderPixelError) throw new Error('Render pixels unavailable.');
      const amplitude = sampled?.reference ? (referenceFlat ? 0 : 0.5) : 1 - context.project.post.dofStrength;
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const value = Math.round(127.5 + (x % 2 ? 1 : -1) * amplitude * 127.5);
        data.set([value, value, value, 255], (y * width + x) * 4);
      }
      return { data, width, height };
    }
  };
  const context = vm.createContext({
    Stage3DVideoTools: null,
    project: {
      objects: objects || [object('plant', 'Plant'), object('lamp', 'Lamp'), object('table', 'Table'), object('presenter', 'Presenter', 'video_subject')],
      camera: { fov: 44, yaw: 20, pitch: 10, roll: 5, target: [0, 1, 0], dist: 6, trackObjId: null },
      post: { focusDist: 6, focusRange: 3, dofStrength: 0.2, autoFocus: true },
      lighting: { floorY: -1.05, keyIntensity: 2, rimIntensity: 1, keyColor: '#ffffff', rimColor: '#112233' },
      envStage: { spaciousness: 1, exposure: 1, contrast: 1, saturation: 1, temp: 0 },
      trackMuted: { post: false }, meta: { title: 'Unchanged scene' }
    },
    currentTime: 0, selectedObjId: 'plant', camManualOverride: false, gizmoMode: 'orbit', isPlaying: true, isRenderingVideo: false,
    undoStack: [{ existing: true }],
    activeInspectorTab: 'none', engine: { ok: true }, canvas: { width: 640, height: 360 },
    clamp: (value, lo, hi) => Math.min(hi, Math.max(lo, value)),
    showToast: message => toasts.push(String(message)),
    ensureEnvStageState: () => context.project.envStage,
    evaluateCamera: () => context.project.camera,
    snapshotProject() { calls.snapshots++; context.undoStack.push(clone(context.project)); },
    syncAllUI() { calls.syncs++; },
    renderFrame() { calls.renders++; },
    renderInspector() {}, updateCamDirtyBadge() {},
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) },
    setTimeout: callback => { queueMicrotask(callback); return 1; },
    envStageStudio: {
      getActiveCapture: () => capture ? { rawMain: reference } : null,
      loadDemoCapture() { calls.demos++; }
    },
    twoFrameSetStudio: { frameA: capture ? reference : null, isMatching: false },
    roomObjectScanner: { propAssets: new Map([['existing', { value: 'keep' }]]) },
    walkMode: { active: false, pos: [0, 1, 2], yaw: 0, pitch: 0 },
    mediaStudio: { webcamActive: false, demoActive: false, stopWebcam() { calls.stopCamera++; this.webcamActive = false; } },
    setGizmoMode(mode) {
      context.gizmoMode = mode;
      if (context.walkMode.active && mode !== 'walk') context.project.camera.target = [9, 9, 9];
      context.walkMode.active = mode === 'walk';
    },
    virtualCamStudio: {
      active: false, cleanFeed: false,
      async toggleVirtualWebcamMode(enabled) { calls.virtual++; this.active = enabled; if (enabled) context.mediaStudio.webcamActive = true; },
      toggleCleanFeedMode(enabled) { this.cleanFeed = enabled; }, syncButtons() {}
    },
    createDefaultObject(type, values) { return { ...object(`new-${context.project.objects.length}`, values.name, type), ...values }; },
    setDirector: {
      applySpaciousness(value) { context.project.envStage.spaciousness = value; },
      applyLightingMood(mood) { context.project.envStage.mood = mood; },
      addSetDecorProp(kind) { calls.adds++; context.project.objects.push(object(`added-${calls.adds}`, kind)); },
      swapWallArtwork() { calls.art++; }
    },
    geminiStudio: {
      isConnected: () => connected,
      iterRunning: false,
      addChat: (role, text) => chats.push({ role, text }),
      log: text => logs.push(text),
      canvasToBase64Jpeg: () => 'mock-viewport-jpeg',
      async callGemini() { calls.remote++; return plan; },
      async generateCustomWallArtWithGemini() { calls.art++; },
      async putMeIn3DSet() { calls.camera++; context.mediaStudio.webcamActive = true; context.virtualCamStudio.active = true; },
      async matchLightingFromWebcamWithGemini() { calls.matches++; },
      async runIterativeGeminiReconstruction() {}, async runGeminiVisionMatch() {}
    }
  });
  vm.runInContext(toolsSource, context);
  vm.runInContext(`${calibrationSource}\nglobalThis.calibration = cameraCalibrationStudio;`, context);
  context.setDirector.executePrompt = vm.runInContext(`({${executeSource}}).executePrompt`, context);
  context.geminiStudio.directSetWithGemini = vm.runInContext(`({${directSource}}).directSetWithGemini`, context);
  return { context, calls, logs, toasts, chats, reference,
    get project() { return context.project; },
    setRenderPixelError(value) { renderPixelError = value; }, setReferenceFlat(value) { referenceFlat = value; } };
}

for (const selector of ['', '  ', 'missing-object']) test(`actual director rejects selector ${JSON.stringify(selector)} before scene mutation`, async () => {
  const h = harness({ plan: { addFurniture: ['lamp'], moveObjects: [{ matchName: selector, deltaPos: [1, 0, 0] }] }, capture: false });
  const before = clone(h.project);
  assert.equal(await h.context.geminiStudio.directSetWithGemini('move the object left'), false);
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots + h.calls.demos + h.calls.adds, 0);
});

test('actual director rejects ambiguous selectors rather than editing the first match', async () => {
  const h = harness({ objects: [object('a', 'Lamp left'), object('b', 'Lamp right')],
    plan: { removeObjects: ['Lamp'] } });
  const before = clone(h.project);
  assert.equal(await h.context.geminiStudio.directSetWithGemini('remove lamp'), false);
  assert.deepEqual(h.project, before);
});

test('actual director protects the presenter even when its exact id is supplied', async () => {
  const h = harness({ plan: { removeObjects: ['presenter'] } });
  assert.equal(await h.context.geminiStudio.directSetWithGemini('remove presenter'), false);
  assert.ok(h.project.objects.some(item => item.id === 'presenter'));
});

for (const [label, plan] of [
  ['non-finite movement', { moveObjects: [{ objectId: 'plant', deltaPos: [NaN, 0, 0] }] }],
  ['non-finite scale', { scaleObjects: [{ objectId: 'plant', factor: Infinity }] }],
  ['non-finite camera', { camera: { fov: -Infinity } }],
  ['invalid color', { recolorObjects: [{ objectId: 'plant', color: 'url(https://invalid.example)' }] }],
  ['more than eight object edits', { moveObjects: Array.from({ length: 9 }, () => ({ objectId: 'plant', deltaPos: [1, 0, 0] })) }],
  ['more than four props', { addProps: Array.from({ length: 5 }, () => ({ shape: 'box' })) }],
  ['more than sixteen total edits', { addFurniture: ['plant'], moveObjects: Array.from({ length: 8 }, () => ({ objectId: 'plant', deltaPos: [1, 0, 0] })), scaleObjects: Array.from({ length: 8 }, () => ({ objectId: 'plant', factor: 1 })) }]
]) test(`actual director rejects ${label} atomically`, async () => {
  const h = harness({ plan });
  const before = clone(h.project);
  assert.equal(await h.context.geminiStudio.directSetWithGemini('edit the plant'), false);
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots, 0);
});

test('valid direct object edits are applied exactly once with stable ids and bounded values', async () => {
  const h = harness({ plan: { moveObjects: [{ objectId: 'plant', deltaPos: [999, 0, -1] }],
    scaleObjects: [{ objectId: 'plant', factor: 1.5 }], recolorObjects: [{ objectId: 'plant', color: '#AABBCC' }] } });
  assert.equal(await h.context.geminiStudio.directSetWithGemini('move plant right'), true);
  const plant = h.project.objects.find(item => item.id === 'plant');
  assert.deepEqual(Array.from(plant.pos), [5, 0, -2]);
  assert.deepEqual(Array.from(plant.scale), [1.5, 1.5, 1.5]);
  assert.equal(plant.material.color, '#aabbcc');
  assert.equal(h.project.objects.length, 4);
});

test('generated zero positions, zero emission, zero temperature, and zero depth of field are preserved', async () => {
  const h = harness({ plan: { addProps: [{ name: 'Zero origin', shape: 'sphere', pos: [0, 0, 0], emissiveStrength: 0 }],
    camera: { yaw: 0, pitch: 0, roll: 0, dofStrength: 0 }, envGrading: { temp: 0 } } });
  assert.equal(await h.context.geminiStudio.directSetWithGemini('add a sphere at the origin'), true);
  const added = h.project.objects.find(item => item.name === 'Zero origin');
  assert.deepEqual(Array.from(added.pos), [0, 0, 0]);
  assert.equal(added.material.emissiveStrength, 0);
  assert.equal(h.project.camera.yaw, 0);
  assert.equal(h.project.post.dofStrength, 0);
  assert.equal(h.project.envStage.temp, 0);
});

for (const prompt of ['make the room warmer', 'do not open webcam', 'never put me in the set',
  'explain how to open webcam', 'what does my camera do?', 'Can I open the webcam?', 'how does Zoom work?']) {
  test(`model camera flags cannot activate hardware for ${JSON.stringify(prompt)}`, async () => {
    const h = harness({ plan: { enableVirtualCam: true, putMeInSet: true } });
    await h.context.geminiStudio.directSetWithGemini(prompt);
    assert.equal(h.calls.camera + h.calls.virtual, 0);
    assert.equal(h.context.mediaStudio.webcamActive, false);
  });
}

test('a negated command is stopped before any remote director request', async () => {
  const h = harness({ plan: { putMeInSet: true } });
  assert.equal(await h.context.setDirector.executePrompt("Don't open my webcam"), false);
  assert.equal(h.calls.remote + h.calls.camera + h.calls.virtual, 0);
});

test('the actual director explicitly rejects empty and unsupported edits without changing scene data', async () => {
  for (const prompt of ['', ' ', 'Please create a carousel of unicorns']) {
    const h = harness({ connected: false }), before = clone(h.project);
    assert.equal(await h.context.setDirector.executePrompt(prompt, false), false);
    assert.deepEqual(h.project, before); assert.equal(h.calls.snapshots + h.calls.adds + h.calls.camera + h.calls.virtual, 0);
  }
});

for (const prompt of ['explain my camera framing', 'what is webcam lighting?', 'how does Zoom work?', 'remove background from uploaded footage']) {
  test(`local fallback does not acquire camera for ${JSON.stringify(prompt)}`, async () => {
    const h = harness({ connected: false });
    await h.context.setDirector.executePrompt(prompt, false);
    assert.equal(h.calls.camera + h.calls.virtual + h.calls.remote, 0);
  });
}

for (const prompt of ['put me in the set', 'Please open my webcam', 'Can you enable the virtual cam?', 'make it warm and start my camera']) {
  test(`explicit local camera request remains available for ${JSON.stringify(prompt)}`, async () => {
    const h = harness({ connected: false });
    await h.context.setDirector.executePrompt(prompt, false);
    assert.equal(h.calls.camera + h.calls.virtual, 1);
  });
}

test('matchWebcamLights flag only invokes existing-source lighting analysis, not camera acquisition', async () => {
  const h = harness({ plan: { matchWebcamLights: true } });
  await h.context.geminiStudio.directSetWithGemini('match the presenter lighting');
  assert.equal(h.calls.matches, 1);
  assert.equal(h.calls.camera + h.calls.virtual, 0);
});

test('local move changes only the named object without adding another matching prop', async () => {
  const h = harness({ connected: false });
  assert.equal(await h.context.setDirector.executePrompt('move plant left', false), true);
  assert.equal(h.project.objects.find(item => item.id === 'plant').pos[0], 0.25);
  assert.equal(h.project.objects.length, 4);
  assert.equal(h.calls.adds, 0);
});

test('local remove removes the named object and does not add a replacement', async () => {
  const h = harness({ connected: false });
  await h.context.setDirector.executePrompt('remove the plant', false);
  assert.equal(h.project.objects.length, 3);
  assert.equal(h.project.objects.some(item => item.id === 'plant'), false);
  assert.equal(h.calls.adds, 0);
});

test('ambiguous local selectors leave the scene unchanged', async () => {
  const h = harness({ connected: false, objects: [object('a', 'Lamp left'), object('b', 'Lamp right')] });
  const before = clone(h.project);
  assert.equal(await h.context.setDirector.executePrompt('move lamp left', false), false);
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots + h.calls.adds, 0);
});

test('remote failure falls back to the actual local parser for a single requested move', async () => {
  const h = harness();
  h.context.geminiStudio.callGemini = async () => { h.calls.remote++; throw new Error('offline'); };
  await h.context.setDirector.executePrompt('move plant left');
  assert.equal(h.project.objects.find(item => item.id === 'plant').pos[0], 0.25);
  assert.equal(h.calls.remote, 1);
  assert.equal(h.calls.adds, 0);
});

test('failed scene application restores project, selection, undo depth and assets without local duplicate edits', async () => {
  const h = harness({ plan: { moveObjects: [{ objectId: 'plant', deltaPos: [-1, 0, 0] }], addFurniture: ['lamp'], camera: { fov: 60 } } });
  const before = clone(h.project);
  h.context.setDirector.addSetDecorProp = () => {
    h.context.roomObjectScanner.propAssets.set('new', { value: 'discard' });
    throw new Error('mesh creation failed');
  };
  assert.equal(await h.context.setDirector.executePrompt('move plant left'), false);
  assert.deepEqual(clone(h.project), before);
  assert.equal(h.context.selectedObjId, 'plant');
  assert.equal(h.context.camManualOverride, false);
  assert.equal(h.context.undoStack.length, 1);
  assert.deepEqual([...h.context.roomObjectScanner.propAssets.keys()], ['existing']);
  assert.match(h.toasts.at(-1), /rolled back/);
});

for (const preexistingCamera of [false, true]) test(`rollback restores UI modes and ${preexistingCamera ? 'keeps an existing' : 'stops a newly activated'} webcam`, async () => {
  const h = harness({ plan: { enterWalkMode: true, putMeInSet: true, matchWebcamLights: true } });
  h.context.mediaStudio.webcamActive = preexistingCamera;
  const before = clone(h.project);
  h.context.geminiStudio.matchLightingFromWebcamWithGemini = async () => { throw new Error('lighting step failed'); };
  assert.deepEqual(clone(await h.context.geminiStudio.directSetWithGemini('put me in the set')), { handled: true, applied: false });
  assert.deepEqual(clone(h.project), before);
  assert.equal(h.context.walkMode.active, false);
  assert.equal(h.context.gizmoMode, 'orbit');
  assert.equal(h.context.virtualCamStudio.active, false);
  assert.equal(h.context.mediaStudio.webcamActive, preexistingCamera);
  assert.equal(h.calls.stopCamera, preexistingCamera ? 0 : 1);
});

test('camera calibration applies zero-valued fields and keeps lens/focus within supported bounds', () => {
  const h = harness();
  h.context.calibration.apply({ fov: 999, yaw: 0, pitch: 0, roll: 0, target: [0, 0, 0], dofStrength: 0, focusDist: 0.2, focusRange: 0.1 });
  assert.equal(h.project.camera.fov, 90);
  assert.equal(h.project.camera.yaw, 0);
  assert.equal(h.project.post.dofStrength, 0);
  assert.equal(h.project.post.autoFocus, false);
  assert.equal(h.project.trackMuted.post, true);
  assert.equal(h.context.camManualOverride, true);
});

test('invalid camera calibration is rejected before undo or scene state changes', () => {
  const h = harness();
  const before = clone(h.project);
  assert.throws(() => h.context.calibration.apply({ fov: 44, dofStrength: Infinity }));
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots, 0);
});

test('saved reference camera restores framing and zero blur after leaving walk mode', () => {
  const h = harness();
  h.project.post.dofStrength = 0;
  h.context.calibration.saveReferenceCamera();
  const saved = clone(h.project.envStage.referenceCamera);
  h.project.camera.fov = 80;
  h.project.post.dofStrength = 1;
  h.context.walkMode.active = true;
  h.context.gizmoMode = 'walk';
  h.context.calibration.restoreReferenceCamera();
  assert.equal(h.context.walkMode.active, false);
  assert.equal(h.project.camera.fov, saved.fov);
  assert.equal(h.project.post.dofStrength, 0);
  assert.deepEqual(Array.from(h.project.camera.target), saved.target);
});

test('reference blur with no reference is explicitly unmeasured and leaves camera state unchanged', async () => {
  const h = harness({ capture: false });
  const before = clone(h.project);
  await h.context.calibration.matchReferenceBlur();
  assert.match(h.context.calibration.blurStatus, /not measured/);
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots + h.calls.remote + h.calls.renders, 0);
});

test('reference blur without WebGL is explicitly unmeasured', async () => {
  const h = harness();
  h.context.engine.ok = false;
  await h.context.calibration.matchReferenceBlur();
  assert.match(h.context.calibration.blurStatus, /not measured/);
  assert.equal(h.calls.renders + h.calls.remote, 0);
});

test('flat reference cannot produce a claimed measured blur result', async () => {
  const h = harness();
  h.setReferenceFlat(true);
  const before = clone(h.project);
  await h.context.calibration.matchReferenceBlur();
  assert.match(h.context.calibration.blurStatus, /not measured.*insufficient edge detail/);
  assert.deepEqual(h.project, before);
  assert.equal(h.calls.snapshots, 0);
  assert.equal(h.context.calibration.blurRunning, false);
});

test('actual reference-blur loop selects the measured best candidate with no provider requests', async () => {
  const h = harness();
  await h.context.calibration.matchReferenceBlur();
  assert.equal(h.project.post.dofStrength, 0.5);
  assert.match(h.context.calibration.blurStatus, /Local edge comparison selected blur 0\.50/);
  assert.match(h.context.calibration.blurStatus, /not recovered lens metadata/);
  assert.equal(h.project.post.focusDist, 6);
  assert.equal(h.context.isPlaying, true);
  assert.equal(h.context.calibration.blurRunning, false);
  assert.equal(h.calls.remote + h.calls.camera + h.calls.virtual, 0);
});

test('unreadable rendered pixels restore prior blur, autofocus, playback, and track mute', async () => {
  const h = harness();
  h.setRenderPixelError(true);
  const before = clone(h.project.post);
  await h.context.calibration.matchReferenceBlur();
  assert.deepEqual(h.project.post, before);
  assert.equal(h.project.trackMuted.post, false);
  assert.equal(h.context.isPlaying, true);
  assert.equal(h.context.calibration.blurRunning, false);
  assert.match(h.context.calibration.blurStatus, /not measured/);
});

test('blur matching refuses concurrent reconstruction or export work', async () => {
  const h = harness();
  h.context.geminiStudio.iterRunning = true;
  await h.context.calibration.matchReferenceBlur();
  assert.equal(h.calls.renders + h.calls.snapshots, 0);
  assert.match(h.toasts.at(-1), /Finish the current comparison/);
});
