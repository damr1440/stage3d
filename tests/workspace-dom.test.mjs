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
    canUndo: false, canRedo: false, objects: [{ id: 'chair', name: 'My chair', type: 'box', visible: true }],
    selectedId: 'chair', selectedName: 'My chair', walkActive: false, playing: false, aspect: '16:9', spaciousness: 1,
    camera: { fov: 42, yaw: 18, pitch: 12, roll: 0, dist: 6, focusDist: 6, focusRange: 2, dofStrength: 0.2 },
    lighting: { keyAzimuth: 36, keyElevation: 48, keyIntensity: 2, keyColor: '#fff4e8', fillIntensity: 0.5, rimIntensity: 1.5, shadowSoftness: 1 },
    webcamActive: false, cameraPending: false, capturePending: false, microphoneActive: false, presenterMode: 'adaptive',
    recording: false, recordTime: '00:00', followLighting: false, lightStatus: 'Local light matcher off', remoteReady: false, status: '',
    ...overrides
  };
  const calls = [], adapter = { getState: () => state };
  for (const action of ['importFiles', 'captureFrame', 'example', 'build', 'refine', 'cancel', 'compare', 'direct', 'addProp',
    'selectObject', 'objectCommand', 'spaciousness', 'camera', 'light', 'mood', 'saveCamera', 'recallCamera', 'matchBlur',
    'startCamera', 'stopCamera', 'presenterMode', 'followLighting', 'matchLight', 'record', 'cleanFeed', 'exportBlender',
    'snapshot', 'exportVideo', 'save', 'open', 'undo', 'redo', 'aiSettings', 'advanced', 'walk', 'gizmo', 'setAspect', 'resize', 'notify']) {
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
