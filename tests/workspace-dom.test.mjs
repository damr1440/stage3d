import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';

const source = await readFile(new URL('../stage3d-workspace.js', import.meta.url), 'utf8');
const applicationMarkup = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));

function harness(overrides = {}, options = {}) {
  const { document, window } = parseHTML(options.markup || `<!doctype html><html><body>
    <header id="legacy-toolbar"></header><nav id="legacy-mobile-nav"></nav>
    <div id="studio-workspace"><aside id="pane-outliner"></aside>
      <main id="pane-viewport"><div id="viewport-stage-wrap"><div id="viewport-stage"><canvas id="gl-canvas"></canvas></div></div></main>
      <aside id="pane-inspector"></aside></div><section id="pane-timeline"></section>
    <button id="btn-exit-clean-feed">Exit clean feed</button></body></html>`);
  // Linkedom has no native select value setter. This supplies browser selection
  // semantics only; all workspace behavior still comes from the actual module.
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', {
    configurable: true,
    get() { return (Array.from(this.options).find(o => o.hasAttribute('selected')) || this.options[0])?.value || ''; },
    set(value) { for (const option of this.options) option.toggleAttribute('selected', option.value === String(value)); }
  });
  Object.defineProperty(document, 'activeElement', { configurable: true, writable: true, value: null });
  const state = {
    title: 'My existing studio', rendererReady: true, hasFrames: false, hasRoom: false,
    frameA: '', frameB: '', referenceLabel: 'Choose two room references', matching: false, score: null, history: [],
    compareActive: false, comparePosition: 0.5, refinePasses: 3, walkBounds: true, voiceSupported: false, listening: false, presenterLoading: false,
    selection: { id: 'chair', name: 'My chair', type: 'box', visible: true, pos: [1, 0, -1], rot: [0, 0, 0], scale: [1, 1, 1], color: '#224466', roughness: 0.5, metallic: 0, opacity: 1 },
    presenter: null, canUndo: false, canRedo: false, objects: [{ id: 'chair', name: 'My chair', type: 'box', visible: true }],
    selectedId: 'chair', selectedName: 'My chair', walkActive: false, playing: false, aspect: '16:9', spaciousness: 1,
    camera: { fov: 42, yaw: 18, pitch: 12, roll: 0, dist: 6, focusDist: 6, focusRange: 2, dofStrength: 0.2, target: [0, 1, 2] },
    blurStatus: '', blurRunning: false,
    lighting: { keyAzimuth: 36, keyElevation: 48, keyIntensity: 2, keyColor: '#fff4e8', fillIntensity: 0.5, rimIntensity: 1.5, shadowSoftness: 1 },
    webcamActive: false, cameraPending: false, capturePending: false, microphoneActive: false, presenterMode: 'adaptive',
    recording: false, recordTime: '00:00', followLighting: false, lightStatus: 'Local light matcher off', remoteReady: false, status: '',
    ...overrides
  };
  const calls = [], adapter = { getState: () => state };
  for (const action of ['importFiles', 'captureFrame', 'example', 'build', 'refine', 'cancel', 'compare', 'direct', 'addProp',
    'selectObject', 'objectCommand', 'spaciousness', 'camera', 'light', 'mood', 'saveCamera', 'recallCamera', 'matchBlur',
    'startCamera', 'stopCamera', 'presenterMode', 'followLighting', 'matchLight', 'record', 'cleanFeed', 'exportBlender',
    'snapshot', 'exportVideo', 'save', 'open', 'undo', 'redo', 'aiSettings', 'advanced', 'walk', 'gizmo', 'setAspect', 'resize', 'notify',
    'importFrame', 'comparePosition', 'refinePasses', 'calibrateRoom', 'objectSettings', 'wallArt', 'uploadArtwork', 'customArtwork',
    'lens', 'focusSelected', 'presenterSettings', 'presenterAction', 'walkBounds', 'walkStep', 'dictate', 'stopDictation', 'uploadPresenter', 'playback']) {
    adapter[action] = (...args) => { calls.push({ action, args }); if (action === 'notify') state.status = String(args[0]); };
  }
  const originalElements = new Map(Array.from(document.querySelectorAll('[id]')).map(el => [el.id, el]));
  const context = vm.createContext({ document, console,
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) });
  if (options.storageGetter) Object.defineProperty(context, 'localStorage', { get: options.storageGetter });
  else if (options.storage) context.localStorage = options.storage;
  vm.runInContext(source, context);
  const controller = context.Stage3DWorkspace.mount(adapter);
  const byId = id => document.getElementById(id);
  const button = text => Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === text);
  const emit = (target, type, extra = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, extra); target.dispatchEvent(event); return event;
  };
  return { state, calls, adapter, controller, document, window, byId, button, emit, originalElements,
    focus(el) { document.activeElement = el; }, cleanup() { controller.destroy(); } };
}

test('simple workspace mounts four accessible workflow steps without starting camera, importing or changing a scene', t => {
  const h = harness(); t.after(h.cleanup);
  assert.ok(h.document.body.classList.contains('simple-studio'));
  assert.equal(h.document.querySelectorAll('[role="tab"]').length, 4);
  for (const step of ['room', 'edit', 'camera', 'record']) {
    const tab = h.byId('s3d-tab-' + step), panel = h.byId('s3d-step-' + step);
    assert.equal(tab.getAttribute('aria-controls'), panel.id);
    assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
    assert.equal(panel.hidden, step !== 'room');
  }
  assert.ok(h.calls.every(c => c.action === 'resize'));
  assert.ok(h.byId('legacy-toolbar')); assert.ok(h.byId('pane-timeline')); assert.ok(h.byId('gl-canvas'));
});

test('step navigation and full-editor round trip preserve the focused prompt element and its unsent draft', t => {
  const h = harness(); t.after(h.cleanup);
  h.controller.setStep('edit'); const prompt = h.byId('s3d-prompt');
  prompt.value = 'Keep this unfinished room edit'; h.focus(prompt);
  h.state.status = 'Background status update'; h.state.selectedName = 'Updated chair'; h.controller.refresh();
  assert.equal(h.byId('s3d-prompt'), prompt); assert.equal(prompt.value, 'Keep this unfinished room edit');
  h.controller.setStep('camera'); h.controller.setStep('record'); h.controller.setStep('edit');
  const modeSwitch = h.byId('s3d-mode-switch');
  // Linkedom does not focus clicked controls; emulate a keyboard-focused toggle.
  for (const mode of ['simple', 'advanced']) h.byId('s3d-mode-' + mode).focus = function () { h.focus(this); };
  h.focus(h.byId('s3d-mode-advanced'));
  h.byId('s3d-mode-advanced').click(); assert.ok(!h.document.body.classList.contains('simple-studio'));
  assert.ok(h.byId('s3d-advanced-modebar').contains(modeSwitch));
  assert.equal(h.byId('s3d-mode-advanced').getAttribute('aria-pressed'), 'true');
  assert.equal(h.document.activeElement, h.byId('s3d-mode-advanced'));
  let escapedKeys = 0;
  const legacyShortcut = () => escapedKeys++;
  h.document.addEventListener('keydown', legacyShortcut);
  for (const [key, code] of [[' ', 'Space'], ['Enter', 'Enter']]) {
    const event = h.emit(h.byId('s3d-mode-simple'), 'keydown', { key, code });
    assert.equal(event.defaultPrevented, false, 'native button activation must remain available');
  }
  h.document.removeEventListener('keydown', legacyShortcut);
  assert.equal(escapedKeys, 0, 'mode activation must not trigger legacy playback shortcuts');
  h.byId('s3d-mode-simple').click(); assert.ok(h.document.body.classList.contains('simple-studio'));
  assert.ok(h.byId('s3d-workspace-header').contains(modeSwitch));
  assert.equal(h.byId('s3d-mode-simple').getAttribute('aria-pressed'), 'true');
  assert.equal(h.document.activeElement, h.byId('s3d-mode-simple'));
  assert.equal(h.byId('s3d-step-edit').hidden, false); assert.equal(prompt.value, 'Keep this unfinished room edit');
  assert.ok(h.calls.every(c => c.action === 'resize'));
});

function memoryStorage(initial) {
  const values = new Map(initial === undefined ? [] : [['stage3d.workspace-mode.v1', initial]]);
  const writes = [];
  return { values, writes, getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { writes.push([key, value]); values.set(key, value); } };
}

test('Simple and Advanced choice is restored across mounts without mutating the scene or requesting hardware', () => {
  const storage = memoryStorage();
  const first = harness({}, { storage });
  assert.ok(first.document.body.classList.contains('simple-studio'));
  assert.equal(storage.writes.length, 0, 'mount does not overwrite the preference');
  const before = plain(first.state);
  first.byId('s3d-mode-advanced').click();
  assert.equal(storage.values.get('stage3d.workspace-mode.v1'), 'advanced');
  assert.deepEqual(plain(first.state), before);
  assert.ok(first.calls.every(c => c.action === 'resize'));
  first.cleanup();

  const restored = harness({}, { storage });
  assert.ok(!restored.document.body.classList.contains('simple-studio'));
  assert.equal(restored.byId('s3d-mode-advanced').getAttribute('aria-pressed'), 'true');
  assert.equal(restored.byId('s3d-mode-simple').getAttribute('aria-pressed'), 'false');
  assert.ok(restored.byId('s3d-advanced-modebar').contains(restored.byId('s3d-mode-switch')));
  assert.equal(storage.writes.length, 1, 'restoring Advanced does not write again');
  assert.ok(restored.calls.every(c => c.action === 'resize'));
  restored.byId('s3d-mode-simple').click(); restored.cleanup();

  const simple = harness({}, { storage });
  assert.ok(simple.document.body.classList.contains('simple-studio'));
  assert.equal(storage.values.get('stage3d.workspace-mode.v1'), 'simple');
  assert.equal(storage.writes.length, 2);
  simple.cleanup();
});

test('invalid stored layouts and unsupported mode changes cannot select a hidden or unintended editor', t => {
  for (const value of ['full', 'unexpected', '<script>bad</script>', '', null]) {
    const storage = memoryStorage(value), h = harness({}, { storage });
    t.after(h.cleanup);
    assert.ok(h.document.body.classList.contains('simple-studio'), String(value));
    assert.equal(storage.writes.length, 0);
    assert.equal(h.controller.setMode('unsupported'), false);
    assert.ok(h.document.body.classList.contains('simple-studio'));
    assert.equal(storage.writes.length, 0);
  }
});

test('blocked preference access or writes never prevent switching between complete editors', t => {
  const environments = [
    { storageGetter() { throw new Error('Storage blocked'); } },
    { storage: { getItem() { throw new Error('Read blocked'); }, setItem() { throw new Error('Write blocked'); } } },
    { storage: { getItem() { return 'advanced'; }, setItem() { throw new Error('Quota exceeded'); } } }
  ];
  for (const options of environments) {
    const h = harness({}, options); t.after(h.cleanup);
    assert.doesNotThrow(() => h.byId('s3d-mode-advanced').click());
    assert.ok(!h.document.body.classList.contains('simple-studio'));
    assert.doesNotThrow(() => h.byId('s3d-mode-simple').click());
    assert.ok(h.document.body.classList.contains('simple-studio'));
    assert.equal(h.document.querySelectorAll('#s3d-mode-switch').length, 1);
    assert.ok(h.calls.every(c => c.action === 'resize'));
  }
});

test('legacy full-mode links select Advanced and mobile pane state survives the Simple round trip', t => {
  const storage = memoryStorage(), h = harness({}, { storage }); t.after(h.cleanup);
  const viewport = h.byId('pane-viewport'), inspector = h.byId('pane-inspector');
  viewport.classList.add('hidden'); inspector.classList.remove('hidden');
  h.controller.setStep('camera');
  assert.equal(h.controller.setMode('full'), true);
  assert.equal(h.byId('s3d-mode-advanced').getAttribute('aria-pressed'), 'true');
  assert.equal(storage.values.get('stage3d.workspace-mode.v1'), 'advanced');
  h.byId('s3d-mode-simple').click(); h.byId('s3d-mode-advanced').click();
  assert.ok(viewport.classList.contains('hidden'));
  assert.ok(!inspector.classList.contains('hidden'));
  h.byId('s3d-mode-simple').click();
  assert.equal(h.byId('s3d-step-camera').hidden, false);
  assert.equal(h.byId('pane-viewport'), viewport);
});

test('Advanced retains every original application control, node and existing listener across layout changes', t => {
  const h = harness({}, { markup: applicationMarkup }); t.after(h.cleanup);
  const important = ['legacy-toolbar', 'btn-open-templates', 'btn-open-presets', 'btn-open-greenscreen',
    'btn-open-envstage', 'pane-outliner', 'pane-inspector', 'pane-timeline', 'btn-open-render',
    'btn-save-json', 'btn-load-json', 'gl-canvas', 'btn-exit-clean-feed'];
  for (const id of important) assert.ok(h.originalElements.has(id), id);
  let clicks = 0;
  const templates = h.byId('btn-open-templates'); templates.addEventListener('click', () => clicks++);
  for (const mode of ['advanced', 'simple', 'advanced']) {
    h.controller.setMode(mode);
    for (const [id, element] of h.originalElements) assert.equal(h.byId(id), element, id);
    assert.equal(h.document.querySelectorAll('#s3d-mode-switch').length, 1);
  }
  templates.click(); assert.equal(clicks, 1);
  assert.ok(h.byId('s3d-advanced-modebar').contains(h.byId('s3d-mode-switch')));
  assert.ok(h.calls.every(c => c.action === 'resize'));
});

test('tab keyboard navigation uses roving selection without running scene or camera actions', t => {
  const h = harness(); t.after(h.cleanup);
  h.emit(h.byId('s3d-tab-room'), 'keydown', { key: 'ArrowRight' });
  assert.equal(h.byId('s3d-tab-edit').getAttribute('aria-selected'), 'true');
  assert.equal(h.byId('s3d-step-edit').hidden, false);
  h.emit(h.byId('s3d-tab-edit'), 'keydown', { key: 'End' });
  assert.equal(h.byId('s3d-tab-record').getAttribute('aria-selected'), 'true');
  assert.ok(h.calls.every(c => c.action === 'resize'));
});

test('scene names, labels and status remain text and preview images reject executable or remote URLs', t => {
  const hostile = '<img src=x onerror="throw 1"><script>throw 2</script>';
  const h = harness({ title: hostile, selectedName: hostile, objects: [{ id: 'x', name: hostile, type: 'box', visible: true }], selectedId: 'x',
    referenceLabel: hostile, status: hostile, frameA: 'javascript:alert(1)', frameB: 'https://attacker.invalid/pixel.png',
    history: [{ label: hostile, thumb: 'data:image/svg+xml;base64,PHN2Zz4=' }] });
  t.after(h.cleanup);
  assert.equal(h.document.querySelector('.s3d-project-name').textContent, hostile);
  assert.equal(h.document.querySelector('.s3d-object-name').textContent, hostile);
  assert.equal(h.document.querySelectorAll('script,img[src="x"],img[src^="https:"],img[src^="javascript:"],img[src^="data:image/svg"]').length, 0);
  assert.equal(h.document.querySelector('[role="status"]').textContent, hostile);
});

test('reference and renderer prerequisites disable build, refine, compare, recording and export until available', t => {
  const h = harness({ rendererReady: false }); t.after(h.cleanup);
  for (const id of ['s3d-build', 's3d-refine', 's3d-compare', 's3d-record', 's3d-export-blender', 's3d-start-camera']) assert.equal(h.byId(id).disabled, true, id);
  h.state.rendererReady = true; h.state.hasFrames = true; h.controller.refresh();
  assert.equal(h.byId('s3d-build').disabled, false); assert.equal(h.byId('s3d-refine').disabled, true);
  assert.equal(h.byId('s3d-compare').disabled, true);
  h.state.hasRoom = true; h.controller.refresh();
  assert.equal(h.byId('s3d-refine').disabled, false); assert.equal(h.byId('s3d-compare').disabled, false);
  assert.equal(h.byId('s3d-cancel').hidden, true);
});

test('build is serialized while pending and cancellation remains reachable', async t => {
  const h = harness({ hasFrames: true }); t.after(h.cleanup); let complete;
  h.adapter.build = () => { h.calls.push({ action: 'build', args: [] }); return new Promise(resolve => { complete = resolve; }); };
  h.byId('s3d-build').click(); h.byId('s3d-build').click();
  assert.equal(h.calls.filter(c => c.action === 'build').length, 1);
  assert.equal(h.byId('s3d-build').disabled, true); assert.equal(h.byId('s3d-cancel').hidden, false);
  h.byId('s3d-cancel').click(); await tick(); assert.equal(h.calls.filter(c => c.action === 'cancel').length, 1);
  complete(); await tick(); assert.equal(h.byId('s3d-build').disabled, false);
});

test('photo input forwards both selected files without reading or uploading them itself', async t => {
  const h = harness(); t.after(h.cleanup); const files = [{ name: 'a.png' }, { name: 'b.jpg' }];
  Object.defineProperty(h.byId('s3d-photo-input'), 'files', { value: files });
  h.emit(h.byId('s3d-photo-input'), 'change'); await tick();
  const call = h.calls.find(c => c.action === 'importFiles'); assert.deepEqual(plain(call.args[0]), files);
  assert.equal(h.byId('s3d-photo-input').value, '');
});

test('individual reference replacement forwards the chosen slot and file without touching the other view', async t => {
  const h = harness({ hasFrames: true, frameA: 'data:image/png;base64,YQ==', frameB: 'data:image/png;base64,Yg==' }); t.after(h.cleanup);
  const original = plain(h.state);
  for (const slot of ['A', 'B']) {
    const input = h.byId('s3d-frame-' + slot.toLowerCase() + '-input');
    const chosen = { name: 'replacement-' + slot + '.png', type: 'image/png', size: 128 };
    Object.defineProperty(input, 'files', { value: [chosen], configurable: true });
    h.emit(input, 'change'); await tick();
    const call = h.calls.filter(c => c.action === 'importFrame').at(-1);
    assert.equal(call.args[0], slot); assert.equal(call.args[1], chosen);
    assert.equal(input.value, '');
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    h.emit(input, 'change'); await tick();
  }
  assert.equal(h.calls.filter(c => c.action === 'importFrame').length, 2);
  assert.equal(h.calls.filter(c => ['importFiles', 'captureFrame', 'startCamera', 'build'].includes(c.action)).length, 0);
  assert.deepEqual(plain(h.state), original);
});

test('comparison controls keep a chosen pass limit and commit a normalized wipe only on change', async t => {
  const h = harness({ hasRoom: true, hasFrames: true, compareActive: true, comparePosition: 0.35, refinePasses: 2 }); t.after(h.cleanup);
  const wipe = h.byId('s3d-compare-wipe'), passes = h.byId('s3d-refine-passes');
  assert.equal(Number(wipe.value), 35); assert.equal(passes.value, '2');
  h.focus(wipe); wipe.value = '74'; h.emit(wipe, 'input'); h.controller.refresh();
  assert.equal(Number(wipe.value), 74); assert.equal(h.calls.filter(c => c.action === 'comparePosition').length, 0);
  h.emit(wipe, 'change'); await tick();
  passes.value = '1'; h.emit(passes, 'change'); await tick();
  assert.deepEqual(h.calls.filter(c => c.action === 'comparePosition').map(c => c.args), [[0.74]]);
  assert.deepEqual(h.calls.filter(c => c.action === 'refinePasses').map(c => c.args), [[1]]);
  assert.equal(h.calls.filter(c => c.action === 'build' || c.action === 'refine').length, 0);
});

test('comparison critique updates even when the history thumbnail and label are unchanged and remains plain text', t => {
  const hostile = '<img src=x onerror="throw 1">';
  const h = harness({ history: [{ label: 'Pass 1', thumb: 'data:image/png;base64,YQ==', score: 42.5, critique: 'Align the left wall' }] }); t.after(h.cleanup);
  let history = h.document.querySelector('.s3d-history');
  assert.match(history.textContent, /42\.5/); assert.match(history.textContent, /Align the left wall/);
  h.state.history[0].score = 64.2; h.state.history[0].critique = hostile; h.controller.refresh();
  history = h.document.querySelector('.s3d-history');
  assert.match(history.textContent, /64\.2/); assert.ok(history.textContent.includes(hostile));
  assert.doesNotMatch(history.textContent, /Align the left wall/);
  assert.equal(history.querySelector('img[src="x"]'), null);
});

test('calibration, lens and focus controls operate from Simple without activating Advanced or hardware', async t => {
  const h = harness({ hasRoom: true, hasFrames: true }); t.after(h.cleanup);
  h.byId('s3d-calibrate-room').click(); await tick();
  h.controller.setStep('camera'); h.byId('s3d-lens-50').click(); await tick();
  h.byId('s3d-focus-selected').click(); await tick();
  assert.deepEqual(h.calls.filter(c => ['calibrateRoom', 'lens', 'focusSelected'].includes(c.action)).map(c => [c.action, plain(c.args)]),
    [['calibrateRoom', []], ['lens', [50]], ['focusSelected', []]]);
  assert.ok(h.document.body.classList.contains('simple-studio'));
  assert.equal(h.byId('s3d-mode-simple').getAttribute('aria-pressed'), 'true');
  assert.equal(h.calls.filter(c => ['advanced', 'startCamera', 'captureFrame', 'build'].includes(c.action)).length, 0);
});

test('fine object controls preserve focused input through refresh and submit only the changed property', async t => {
  const h = harness(); t.after(h.cleanup); h.controller.setStep('edit');
  const pos = h.byId('s3d-object-posX'), name = h.byId('s3d-object-name');
  h.focus(pos); pos.value = '-2.5'; h.emit(pos, 'input'); h.controller.refresh();
  assert.equal(pos.value, '-2.5'); assert.equal(h.calls.filter(c => c.action === 'objectSettings').length, 0);
  h.emit(pos, 'change'); await tick();
  h.focus(name); name.value = 'New chair label'; h.controller.refresh();
  assert.equal(name.value, 'New chair label'); h.emit(name, 'change'); await tick();
  const roughness = h.byId('s3d-object-roughness'); roughness.value = '0.36'; h.emit(roughness, 'change'); await tick();
  assert.deepEqual(plain(h.calls.filter(c => c.action === 'objectSettings').map(c => c.args)), [[{ posX: -2.5 }], [{ name: 'New chair label' }], [{ roughness: 0.36 }]]);
  h.controller.setMode('advanced'); h.controller.setMode('simple');
  assert.equal(h.byId('s3d-object-name'), name); assert.equal(h.byId('s3d-object-posX'), pos);
  assert.equal(h.calls.filter(c => c.action === 'selectObject' || c.action === 'advanced').length, 0);
});

test('wall art file and preset choices stay explicit and never invoke a remote artwork action', async t => {
  const h = harness(); t.after(h.cleanup);
  const file = { name: 'my-painting.webp', type: 'image/webp', size: 1024 }, input = h.byId('s3d-artwork-input');
  Object.defineProperty(input, 'files', { value: [file] }); h.emit(input, 'change'); await tick();
  assert.equal(h.calls.find(c => c.action === 'uploadArtwork').args[0], file); assert.equal(input.value, '');
  h.document.querySelector('[data-art-style="ocean"]').click(); await tick();
  assert.deepEqual(h.calls.find(c => c.action === 'wallArt').args, ['ocean']);
  assert.equal(h.calls.filter(c => ['customArtwork', 'direct', 'startCamera', 'advanced'].includes(c.action)).length, 0);
});

test('AI artwork submission preserves newer, rejected and oversized drafts and serializes pending work', async t => {
  const h = harness({ remoteReady: true }); t.after(h.cleanup); let finish;
  const prompt = h.byId('s3d-artwork-prompt'), submit = () => h.emit(prompt.closest('form'), 'submit');
  h.adapter.customArtwork = text => { h.calls.push({ action: 'customArtwork', args: [text] }); return new Promise(resolve => { finish = resolve; }); };
  prompt.value = 'Ocean at sunset'; submit(); submit();
  assert.equal(h.calls.filter(c => c.action === 'customArtwork').length, 1);
  assert.equal(h.byId('s3d-create-artwork').disabled, true);
  prompt.value = 'A newer idea'; finish(true); await tick(); assert.equal(prompt.value, 'A newer idea');
  assert.equal(h.byId('s3d-create-artwork').disabled, false);
  h.adapter.customArtwork = async () => false; submit(); await tick(); assert.equal(prompt.value, 'A newer idea');
  h.adapter.customArtwork = async () => { throw new Error('Artwork generation unavailable'); }; submit(); await tick(); assert.equal(prompt.value, 'A newer idea');
  let invoked = false; h.adapter.customArtwork = () => { invoked = true; }; prompt.value = 'x'.repeat(801); submit(); await tick();
  assert.equal(invoked, false); assert.equal(prompt.value.length, 801); assert.equal(Number(prompt.maxLength), 800);
});

test('presenter matte controls and touch walkthrough delegate bounded choices without leaving Simple', async t => {
  const presenter = { id: 'presenter', sourceMode: 'webcam', keyMode: 6, keyColor: '#00b140', similarity: 0.16,
    smoothness: 0.12, spill: 0.78, choke: 0, sceneBlend: 0.5, lightWrap: 0.7, exposure: 1, saturation: 1,
    width: 2, height: 2, groundShadow: true, billboard: true, flipX: false, matteView: false };
  const h = harness({ hasRoom: true, hasFrames: true, webcamActive: true, presenter, walkActive: true }); t.after(h.cleanup);
  const similarity = h.byId('s3d-presenter-similarity'); similarity.value = '0.25'; h.emit(similarity, 'change'); await tick();
  h.byId('s3d-sample-key').click(); await tick(); h.byId('s3d-clean-plate').click(); await tick();
  for (const direction of ['forward', 'lookRight']) { h.byId('s3d-walk-' + direction).click(); await tick(); }
  assert.deepEqual(plain(h.calls.filter(c => c.action === 'presenterSettings').map(c => c.args)), [[{ similarity: 0.25 }]]);
  assert.deepEqual(h.calls.filter(c => c.action === 'presenterAction').map(c => c.args), [['sampleKey'], ['cleanPlate']]);
  assert.deepEqual(h.calls.filter(c => c.action === 'walkStep').map(c => c.args), [['forward'], ['lookRight']]);
  assert.ok(h.document.body.classList.contains('simple-studio'));
  assert.equal(h.calls.filter(c => ['advanced', 'startCamera', 'build', 'direct'].includes(c.action)).length, 0);
});

test('new Simple controls expose readiness without starting a source or building a replacement scene', t => {
  const h = harness(); t.after(h.cleanup);
  for (const id of ['s3d-compare-wipe', 's3d-calibrate-room', 's3d-create-artwork', 's3d-walk-forward']) assert.equal(h.byId(id).disabled, true, id);
  assert.equal(h.byId('s3d-presenter-settings').disabled, true);
  h.state.hasRoom = true; h.state.hasFrames = true; h.state.compareActive = true; h.state.walkActive = true;
  h.state.remoteReady = true; h.state.presenter = { id: 'chosen', sourceMode: 'upload', keyMode: 0 }; h.controller.refresh();
  for (const id of ['s3d-compare-wipe', 's3d-calibrate-room', 's3d-create-artwork', 's3d-walk-forward']) assert.equal(h.byId(id).disabled, false, id);
  assert.equal(h.byId('s3d-presenter-settings').disabled, false);
  h.state.rendererReady = false; h.controller.refresh();
  for (const id of ['s3d-compare-wipe', 's3d-calibrate-room', 's3d-walk-forward']) assert.equal(h.byId(id).disabled, true, id);
  assert.ok(h.calls.every(c => c.action === 'resize'));
});

test('dictation is opt-in and writes reviewable text without submitting an edit or activating the presenter camera', async t => {
  const h = harness({ voiceSupported: true }); t.after(h.cleanup); let finish;
  const prompt = h.byId('s3d-prompt'); prompt.value = 'Keep my chair.';
  h.adapter.dictate = () => { h.calls.push({ action: 'dictate', args: [] }); return new Promise(resolve => { finish = resolve; }); };
  h.byId('s3d-dictate').click(); h.byId('s3d-dictate').click();
  assert.equal(h.calls.filter(c => c.action === 'dictate').length, 1);
  assert.equal(h.byId('s3d-stop-dictation').hidden, false); assert.equal(h.byId('s3d-dictate').disabled, true);
  finish('Make the room brighter'); await tick();
  assert.ok(prompt.value.includes('Keep my chair.')); assert.ok(prompt.value.includes('Make the room brighter'));
  assert.equal(h.byId('s3d-stop-dictation').hidden, true);
  assert.equal(h.calls.filter(c => ['direct', 'startCamera', 'captureFrame', 'build'].includes(c.action)).length, 0);
});

test('dictation completion cannot overwrite a typed draft or a newer listening request after cancellation', async t => {
  const h = harness({ voiceSupported: true }); t.after(h.cleanup); const completions = [];
  const prompt = h.byId('s3d-prompt'); h.adapter.dictate = () => new Promise(resolve => { completions.push(resolve); });
  h.byId('s3d-dictate').click(); prompt.value = 'I typed this instead'; h.emit(prompt, 'input');
  completions[0]('Old speech'); await tick(); assert.equal(prompt.value, 'I typed this instead');
  h.byId('s3d-dictate').click(); h.byId('s3d-stop-dictation').click(); await tick();
  h.byId('s3d-dictate').click(); completions[1]('Cancelled speech'); await tick();
  assert.equal(prompt.value, 'I typed this instead'); assert.equal(h.byId('s3d-dictate').disabled, true);
  completions[2]('Latest speech'); await tick();
  assert.ok(prompt.value.includes('Latest speech')); assert.doesNotMatch(prompt.value, /Cancelled speech|Old speech/);
  assert.equal(h.calls.filter(c => c.action === 'stopDictation').length, 1);
  assert.equal(h.calls.filter(c => c.action === 'direct').length, 0);
});

test('unsupported dictation stays disabled and destroying the UI cancels only its active voice session', async () => {
  const unavailable = harness(); assert.equal(unavailable.byId('s3d-dictate').disabled, true);
  unavailable.byId('s3d-dictate').click(); assert.equal(unavailable.calls.filter(c => c.action === 'dictate').length, 0);
  unavailable.cleanup(); assert.equal(unavailable.calls.filter(c => c.action === 'stopDictation').length, 0);
  const active = harness({ voiceSupported: true }); let finish;
  active.adapter.dictate = () => new Promise(resolve => { finish = resolve; }); active.byId('s3d-dictate').click(); active.cleanup();
  assert.equal(active.calls.filter(c => c.action === 'stopDictation').length, 1);
  finish('Late result after destroy'); await tick(); assert.equal(active.byId('s3d-workspace-panel'), null);
  assert.equal(active.calls.filter(c => c.action === 'direct').length, 0);
});

test('presenter upload forwards the selected file and blocks competing camera setup while decoding', async t => {
  const h = harness(); t.after(h.cleanup); let finish;
  h.adapter.uploadPresenter = file => { h.calls.push({ action: 'uploadPresenter', args: [file] }); return new Promise(resolve => { finish = resolve; }); };
  const file = { name: 'speaker.webm', type: 'video/webm', size: 4000 }, input = h.byId('s3d-presenter-input');
  Object.defineProperty(input, 'files', { value: [file] }); h.emit(input, 'change');
  assert.equal(h.calls.find(c => c.action === 'uploadPresenter').args[0], file); assert.equal(input.value, '');
  assert.equal(h.byId('s3d-start-camera').disabled, true); assert.equal(h.byId('s3d-upload-presenter').disabled, true);
  finish(true); await tick(); assert.equal(h.byId('s3d-start-camera').disabled, false); assert.equal(h.byId('s3d-upload-presenter').disabled, false);
  assert.equal(h.calls.filter(c => ['startCamera', 'captureFrame', 'direct', 'build'].includes(c.action)).length, 0);
});

test('leaving the edit panel, switching to Advanced or blurring the window stops dictation and discards its late transcript', async t => {
  for (const leave of ['panel', 'advanced', 'blur']) {
    const h = harness({ voiceSupported: true }); t.after(h.cleanup); h.controller.setStep('edit'); let finish;
    const prompt = h.byId('s3d-prompt'); prompt.value = 'Retain my typed instructions';
    h.adapter.dictate = () => new Promise(resolve => { finish = resolve; }); h.byId('s3d-dictate').click();
    if (leave === 'panel') h.controller.setStep('camera');
    if (leave === 'advanced') h.controller.setMode('advanced');
    if (leave === 'blur') h.window.dispatchEvent(new h.window.Event('blur'));
    await tick(); assert.equal(h.calls.filter(c => c.action === 'stopDictation').length, 1, leave);
    finish('Stale spoken edit'); await tick(); assert.equal(prompt.value, 'Retain my typed instructions');
    assert.equal(h.byId('s3d-stop-dictation').hidden, true); assert.equal(h.calls.filter(c => c.action === 'direct').length, 0);
  }
});

test('camera target fields preserve the other coordinates and blur status remains text while matching is busy', async t => {
  const h = harness({ hasFrames: true, hasRoom: true }); t.after(h.cleanup);
  const x = h.byId('s3d-camera-target-X'); x.value = '-3'; h.emit(x, 'change'); await tick();
  assert.deepEqual(plain(h.calls.find(c => c.action === 'camera').args), [{ target: [-3, 1, 2] }]);
  const hostile = '<img src=x onerror="throw 1">'; h.state.blurRunning = true; h.state.blurStatus = hostile; h.controller.refresh();
  assert.equal(h.button('Match reference blur').disabled, true); assert.equal(h.byId('s3d-blur-status').textContent, hostile);
  assert.equal(h.byId('s3d-blur-status').querySelector('img'), null);
  assert.equal(h.byId('s3d-blur-status').getAttribute('aria-live'), 'polite');
});

test('comparison provenance and acceptance status update independently of its image and score', t => {
  const h = harness({ history: [{ label: 'Comparison', thumb: '', score: 50, source: 'local', accepted: true }] }); t.after(h.cleanup);
  const history = h.document.querySelector('.s3d-history'); assert.match(history.textContent, /Local/); assert.match(history.textContent, /Accepted/);
  h.state.history[0].source = 'remote'; h.state.history[0].accepted = false; h.controller.refresh();
  assert.match(history.textContent, /AI/); assert.match(history.textContent, /Rejected/); assert.doesNotMatch(history.textContent, /Accepted/);
});

test('advanced presenter matte modes remain represented accurately and opening their details does not change keying', async t => {
  const h = harness({ presenterMode: 'custom', presenter: { id: 'chosen', keyMode: 4, hasCleanPlate: true } }); t.after(h.cleanup);
  const selection = h.document.querySelector('select[aria-label="Background removal"]'); assert.equal(selection.value, 'custom');
  h.emit(selection, 'change'); await tick();
  assert.equal(h.byId('s3d-presenter-settings').closest('details').open, true);
  assert.equal(h.calls.filter(c => c.action === 'presenterMode' || c.action === 'presenterSettings').length, 0);
  assert.ok(h.document.body.classList.contains('simple-studio'));
});

test('local clip playback is explicit and the transport follows the current playing state', async t => {
  const h = harness(); t.after(h.cleanup); const play = h.byId('s3d-playback');
  assert.match(play.textContent, /Play/); assert.equal(h.calls.filter(c => c.action === 'playback').length, 0);
  play.click(); await tick(); assert.equal(h.calls.filter(c => c.action === 'playback').length, 1);
  h.state.playing = true; h.controller.refresh(); assert.match(play.textContent, /Pause/);
  h.state.rendererReady = false; h.controller.refresh(); assert.equal(play.disabled, true);
  assert.equal(h.calls.filter(c => ['startCamera', 'captureFrame', 'record', 'direct'].includes(c.action)).length, 0);
});

test('prompt submission preserves a newer draft written while an earlier edit is pending', async t => {
  const h = harness(); t.after(h.cleanup); let complete;
  h.adapter.direct = text => { h.calls.push({ action: 'direct', args: [text] }); return new Promise(resolve => { complete = resolve; }); };
  const prompt = h.byId('s3d-prompt'); prompt.value = 'add plant';
  h.emit(prompt.closest('form'), 'submit'); assert.equal(h.byId('s3d-apply-edit').disabled, true);
  prompt.value = 'now change the lighting'; complete(); await tick();
  assert.equal(prompt.value, 'now change the lighting'); assert.equal(h.byId('s3d-apply-edit').disabled, false);
  assert.deepEqual(h.calls.filter(c => c.action === 'direct').map(c => c.args), [['add plant']]);
});

test('failed or oversized prompt submissions preserve text and do not silently drop the draft', async t => {
  const h = harness(); t.after(h.cleanup); const prompt = h.byId('s3d-prompt');
  h.adapter.direct = async () => { throw new Error('Edit unavailable'); };
  prompt.value = 'Keep my scene'; h.emit(prompt.closest('form'), 'submit'); await tick();
  assert.equal(prompt.value, 'Keep my scene'); assert.ok(h.calls.some(c => c.action === 'notify' && c.args[0] === 'Edit unavailable'));
  h.adapter.direct = async () => false;
  prompt.value = 'Retain an edit rejected by the director'; h.emit(prompt.closest('form'), 'submit'); await tick();
  assert.equal(prompt.value, 'Retain an edit rejected by the director');
  prompt.value = 'x'.repeat(1501); let invoked = false; h.adapter.direct = () => { invoked = true; };
  h.emit(prompt.closest('form'), 'submit'); await tick();
  assert.equal(invoked, false); assert.equal(prompt.value.length, 1501); assert.equal(Number(prompt.maxLength), 1500);
});

test('range controls preview their values without repeated mutations and commit once on change', async t => {
  const h = harness(); t.after(h.cleanup);
  const slider = h.document.querySelector('input[aria-label="Room spaciousness"]'); h.focus(slider);
  slider.value = '1.5'; h.emit(slider, 'input'); h.controller.refresh();
  assert.equal(slider.value, '1.5'); assert.equal(h.calls.filter(c => c.action === 'spaciousness').length, 0);
  h.emit(slider, 'change'); await tick();
  assert.deepEqual(h.calls.filter(c => c.action === 'spaciousness').map(c => c.args), [[1.5]]);
});

test('camera startup is explicit, microphone defaults off, and pending setup can be stopped', async t => {
  const h = harness(); t.after(h.cleanup); h.controller.setStep('record');
  assert.equal(h.byId('s3d-include-microphone').checked, false);
  assert.equal(h.calls.filter(c => c.action === 'startCamera').length, 0);
  let complete; h.adapter.startCamera = options => { h.calls.push({ action: 'startCamera', args: [options] }); return new Promise(resolve => { complete = resolve; }); };
  h.byId('s3d-start-camera').click();
  assert.deepEqual(plain(h.calls.find(c => c.action === 'startCamera').args), [{ audio: false }]);
  assert.equal(h.byId('s3d-stop-camera').hidden, false);
  h.byId('s3d-stop-camera').click(); complete(); await tick();
  assert.equal(h.calls.filter(c => c.action === 'stopCamera').length, 1);
});

test('cancelling camera permission setup permits an immediate retry without stale completion unlocking the newer request', async t => {
  const h = harness(); t.after(h.cleanup); const completions = [];
  h.adapter.startCamera = () => new Promise(resolve => { completions.push(resolve); });
  const start = h.byId('s3d-start-camera');
  start.click(); assert.equal(start.disabled, true);
  h.byId('s3d-stop-camera').click(); await tick();
  assert.equal(start.disabled, false); assert.equal(start.hidden, false);
  start.click(); assert.equal(completions.length, 2);
  completions[0](false); await tick();
  assert.equal(start.disabled, true); assert.equal(h.byId('s3d-stop-camera').hidden, false);
  start.click(); assert.equal(completions.length, 2);
  completions[1](true); await tick();
  assert.equal(start.disabled, false);
});

test('presenter mode and recording/camera stop controls track current state across workflow steps', t => {
  const h = harness({ webcamActive: true, presenterMode: 'adaptive', recording: true, recordTime: '01:12' }); t.after(h.cleanup);
  const select = h.document.querySelector('select[aria-label="Background removal"]'); assert.equal(select.value, 'adaptive');
  assert.equal(h.byId('s3d-stop-camera').hidden, false); assert.equal(h.byId('s3d-stop-recording').hidden, false);
  h.controller.setStep('room'); assert.equal(h.byId('s3d-stop-recording').hidden, false);
  h.state.presenterMode = 'original'; h.state.recording = false; h.state.webcamActive = false; h.controller.refresh();
  assert.equal(select.value, 'original'); assert.equal(h.byId('s3d-stop-recording').hidden, true);
  assert.equal(h.byId('s3d-stop-camera').hidden, true);
});

test('object rows update safely without dropping the selected item when a scene exceeds the compact list limit', t => {
  const objects = Array.from({ length: 90 }, (_, i) => ({ id: String(i), name: 'Object ' + i, type: 'box', visible: true }));
  const h = harness({ objects, selectedId: '89', selectedName: 'Object 89' }); t.after(h.cleanup);
  assert.equal(h.document.querySelectorAll('.s3d-object').length, 81);
  const selected = h.document.querySelector('.s3d-object[aria-pressed="true"]'); assert.match(selected.textContent, /Object 89/);
  h.state.objects = [{ id: '89', name: 'Renamed object', type: 'box', visible: true }]; h.state.selectedName = 'Renamed object'; h.controller.refresh();
  assert.equal(h.document.querySelector('.s3d-object'), selected); assert.match(selected.textContent, /Renamed object/);
});

test('destroy removes only workspace-owned UI and retains the complete legacy editor and canvas', () => {
  const h = harness(); const canvas = h.byId('gl-canvas'); h.cleanup();
  assert.equal(h.byId('s3d-workspace-header'), null); assert.equal(h.byId('s3d-workspace-panel'), null);
  assert.equal(h.byId('s3d-mode-switch'), null); assert.equal(h.byId('s3d-advanced-modebar'), null);
  assert.ok(!h.document.body.classList.contains('simple-studio'));
  assert.equal(h.byId('gl-canvas'), canvas); assert.ok(h.byId('pane-inspector')); assert.ok(h.byId('legacy-toolbar')); assert.ok(h.byId('btn-exit-clean-feed'));
});
