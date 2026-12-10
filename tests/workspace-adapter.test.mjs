import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const helpers = await readFile(new URL('../stage3d-video-tools.js', import.meta.url), 'utf8');
const start = html.indexOf('    function createSimpleWorkspaceAdapter(');
const end = html.indexOf('\n    }\n', start) + '\n    }'.length;
assert.ok(start > 0 && end > start, 'The actual workspace adapter must be present.');
const source = html.slice(start, end);
const plateStart = html.indexOf('      rememberBackgroundFor(subject)');
const plateEnd = html.indexOf('      captureCleanPlate(', plateStart);
assert.ok(plateStart > 0 && plateEnd > plateStart, 'The actual source-owned background plate helpers must be present.');
const plateSource = html.slice(plateStart, plateEnd);
const plain = value => JSON.parse(JSON.stringify(value));
const sceneObject = (id, type = 'box') => ({ id, type, name: id, visible: true,
  pos: [1, 0, -1], rot: [0, 0, 0], scale: [1, 1, 1], params: {},
  material: { color: '#224466' }, keyframes: [], motion: {} });

function harness(options = {}) {
  const { document, window } = parseHTML('<html><body><div id="toast"></div><div id="inspector-body"></div><div id="pane-viewport"></div><div id="viewport-stage-wrap"></div></body></html>');
  const calls = { snapshots: 0, syncs: 0, renders: 0, thumbs: 0, builds: [], direct: [], imports: [],
    camera: [], captures: [], frames: [], stops: 0, temporaryStops: 0, temporaryPauses: 0,
    subjects: 0, demos: 0, notifications: [], actions: [], videoConstraints: [], undos: 0, redos: 0, decodes: [], providers: [] };
  const track = { stop() { calls.temporaryStops++; }, readyState: 'live' };
  const temporaryStream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const mountedStream = { getTracks: () => [{ stop() { calls.stops++; } }] };
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 2, paused: false, currentTime: 1,
    srcObject: mountedStream, play: async () => {}, pause() {}, getAttribute: () => null };
  const realCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const element = realCreate(tag);
    if (tag === 'video') Object.assign(element, { videoWidth: 1280, videoHeight: 720, readyState: 2,
      play: async () => {}, pause: () => { calls.temporaryPauses++; }, load() {} });
    return element;
  };
  const initial = {
    meta: { title: 'Keep my edited set', aspect: '16:9', duration: 8 },
    objects: [sceneObject('Chair'), sceneObject('Lamp'), sceneObject('Artwork')],
    camera: { fov: 44, yaw: 18, pitch: 12, roll: 0, dist: 5.4, target: [0, 0, 0], keyframes: [] },
    post: { focusDist: 5.5, focusRange: 2.4, dofStrength: 0.2 },
    lighting: { keyAzimuth: 36, keyElevation: 48, keyIntensity: 2.75, keyColor: '#fff4e8',
      fillIntensity: 0.45, rimIntensity: 1.75, shadowSoftness: 1, floorY: -1.05 },
    envStage: { enabled: true, spaciousness: 1, lightMatchMode: 'off', width: 11, depth: 12, height: 6 },
    trackMuted: { lighting: false, post: false }, credential: 'PRIVATE_VALUE_MUST_STAY_OUT_OF_UI_STATE'
  };
  let capture = options.capture === false ? null : { id: 'room-1', name: 'Existing room', label: 'Existing room' };
  const nodes = new Map();
  const originalGet = document.getElementById.bind(document);
  document.getElementById = id => {
    const existing = originalGet(id); if (existing) return existing;
    if (!nodes.has(id)) { const node = realCreate('button'); node.id = id; node.addEventListener('click', () => calls.actions.push(id)); nodes.set(id, node); }
    return nodes.get(id);
  };
  const context = vm.createContext({ document, window, console, AbortController, Blob, URL, performance,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 2)), clearTimeout,
    requestAnimationFrame: fn => queueMicrotask(() => fn(performance.now())),
    navigator: { mediaDevices: { async getUserMedia(constraints) {
      calls.videoConstraints.push(plain(constraints));
      if (options.captureFailure) throw new Error('Camera permission denied.');
      return temporaryStream;
    } } },
    project: initial, selectedObjId: 'Chair', activeInspectorTab: 'studio', currentTime: 0,
    engine: { ok: options.renderer !== false }, canvas: { width: 640, height: 360 },
    camManualOverride: false, gizmoMode: 'orbit', isPlaying: false, isRenderingVideo: false,
    undoStack: [], redoStack: [], simpleWorkspace: null, simpleWorkspaceStatus: 'Ready', workspaceStatus: 'Ready',
    getActiveVideoSubject: () => context.project.objects.find(o => o.type === 'video_subject' && o.id === context.selectedObjId)
      || context.project.objects.find(o => o.type === 'video_subject') || null,
    ensureVideoSubjectOnStage(mode) {
      calls.subjects++; let subject = context.project.objects.find(o => o.type === 'video_subject');
      if (!subject) { subject = sceneObject('Presenter', 'video_subject'); subject.params.sourceMode = mode; context.project.objects.push(subject); }
      return subject;
    },
    ensureEnvStageState: () => context.project.envStage,
    evaluateCamera: () => context.project.camera, evaluatePost: () => context.project.post,
    evaluateObjectTransform: obj => obj,
    evaluateLighting: () => context.project.lighting,
    clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
    snapshotProject() { calls.snapshots++; context.undoStack.push(plain(context.project)); },
    syncAllUI() { calls.syncs++; }, renderInspector() { calls.renders++; }, renderOutliner() {},
    updateCamDirtyBadge() {}, syncEnvStageBadge() {}, syncLiveCamDock() {}, renderLightProbeUI() {}, syncAspectButtons() {},
    resizeViewportBox() { calls.actions.push('resize'); },
    showToast(message) { calls.notifications.push(String(message)); document.getElementById('toast').textContent = String(message); },
    undo() { calls.undos++; }, redo() { calls.redos++; },
    setGizmoMode(mode) { context.gizmoMode = mode; context.walkMode.active = mode === 'walk'; },
    frameCameraForPresenterInSet() { calls.actions.push('framePresenter'); },
    autoBlendSubjectToScene() { calls.actions.push('blendPresenter'); },
    exportSceneToBlender() { calls.actions.push('exportBlender'); }, exportPNGSnapshot() { calls.actions.push('snapshot'); },
    openGeminiModal() { calls.actions.push('aiSettings'); }, openEnvStageBuilder() { calls.actions.push('calibration'); },
    openGreenScreenStudio() { calls.actions.push('presenterSettings'); },
    makeId: type => type + '-copy',
    createDefaultObject: (type, values = {}) => ({ ...sceneObject(type + '-new', type), ...values, params: { ...values.params } }),
    ASPECT_RATIOS: { '16:9': {}, '9:16': {}, '1:1': {}, '4:5': {}, '21:9': {} },
    roomObjectScanner: { inpaintRoomBackground() { calls.actions.push('inpaint'); } },
    walkMode: { active: false, pos: [0, 1, 2], yaw: 0, pitch: 0, keys: new Set(), tick() { calls.actions.push('walkTick'); } },
    virtualCamStudio: { active: false, cleanFeed: false, syncButtons() {}, toggleCleanFeedMode(value) { this.cleanFeed = value; calls.actions.push('cleanFeed'); } },
    roomSetWizard: { async handleFiles(files) { calls.imports.push(files); }, selectedStyle: 'loft',
      async decodePhoto(file, signal) { calls.decodes.push({ file, signal }); return { id: file.name, width: 640, height: 360 }; } },
    mediaStudio: { webcamActive: !!options.webcam, webcamVideo: video, webcamStream: options.webcam ? mountedStream : null, webcamRequestSequence: 0,
      liveRecActive: false, liveRecStart: 0, liveRecElapsed: 0, uploadedMap: new Map(),
      async waitForVideoFrame() { return options.frameFailure !== true; },
      async startWebcam(subject, device, opts) {
        this.webcamRequestSequence++;
        calls.camera.push({ subject, device, opts });
        if (options.cameraFailure) return false;
        this.webcamActive = true; this.webcamStream = mountedStream;
        const selected = subject || context.ensureVideoSubjectOnStage('webcam'); selected.params.sourceMode = 'webcam';
        return true;
      },
      stopWebcam() { calls.stops++; this.webcamRequestSequence++; this.webcamActive = false; this.webcamStream = null; },
      startDemo() { calls.demos++; throw new Error('Unexpected demo fallback'); },
      async toggleLiveRecord() { calls.actions.push('record'); this.liveRecActive = !this.liveRecActive; }
    },
    envStageStudio: { getActiveCapture: () => capture, captures: capture ? [capture] : [],
      makeThumbDataUrl(frame) { calls.thumbs++; return 'data:image/png;base64,' + frame.id; },
      isLightSourceReady: source => !!source && source.readyState >= 2 && source.videoWidth > 0,
      getLiveLightState: () => ({ status: 'idle', label: 'Local light matcher off' }),
      loadDemoCapture() { calls.demos++; }, tickRealtimeLightMatcher() {}, lastRealtimeProbeMs: 0 },
    twoFrameSetStudio: { frameA: options.frames === false ? null : { id: 'A' }, frameB: options.frames === false ? null : { id: 'B' },
      frameRevision: 1, frameLoadSequence: 0, refCompareActive: false, refComparePos: 0.5, frameProvenance: { source: 'photo', frameSources: ['photo', 'photo'] }, lastMatchPct: null, isMatching: false,
      getFramePairDescription: () => 'Two reference frames; camera baseline and room scale are uncalibrated.',
      cloneSourceCanvas(source) { calls.captures.push(source); return { id: 'captured-' + calls.captures.length, width: 1280, height: 720 }; },
      setReferenceFrames(a, b, metadata) { this.frameA = a; this.frameB = b; this.frameProvenance = metadata; this.frameRevision++; calls.frames.push({ a, b, metadata }); },
      cancelPixelMatch() { calls.actions.push('cancelPixelMatch'); }, cancelReferenceWork() { this.frameLoadSequence++; calls.actions.push('cancelReferenceWork'); },
      toggleRefCompare() { this.refCompareActive = !this.refCompareActive; calls.actions.push('compare'); },
      updateRefCompareClip() { calls.actions.push('syncCompare'); },
      generateDemoTwoFramePair(style) { calls.actions.push(['example', style]); }
    },
    geminiStudio: { iterRunning: false, iterHistory: [], lastIterResult: null, isConnected: () => false,
      iterController: { abort() { calls.actions.push('abort'); } },
      async runIterativeGeminiReconstruction(...args) { calls.builds.push(args); return { measured: false }; },
      async matchLightingFromWebcamWithGemini() { calls.actions.push('matchLight'); },
      async callGemini(options) { calls.providers.push(options); throw new Error('Mock provider unavailable'); }
    },
    setDirector: { async executePrompt(...args) { calls.direct.push(args); },
      addSetDecorProp(kind) { calls.actions.push(['addProp', kind]); },
      applySpaciousness(value) { context.project.envStage.spaciousness = value; },
      applyLightingMood(value) { calls.actions.push(['mood', value]); },
      swapWallArtwork(...args) { calls.actions.push(['wallArt', ...args]); } },
    cameraCalibrationStudio: { apply(values) { Object.assign(context.project.camera, values); calls.actions.push(['camera', values]); },
      saveReferenceCamera() { calls.actions.push('saveCamera'); }, restoreReferenceCamera() { calls.actions.push('recallCamera'); },
      async matchReferenceBlur() { calls.actions.push('matchBlur'); } }
  });
  vm.runInContext(helpers, context);
  vm.runInContext('Object.assign(mediaStudio, ({' + plateSource + '\n}));', context);
  vm.runInContext(source + '\nglobalThis.adapter = createSimpleWorkspaceAdapter();', context);
  return { context, adapter: context.adapter, calls, document, video, mountedStream, temporaryStream,
    setCapture(value) { capture = value; context.envStageStudio.captures = value ? [value] : []; }, get project() { return context.project; } };
}

async function rejectedWithoutMutation(h, action, value) {
  assert.equal(typeof h.adapter[action], 'function', action + ' must exist on the actual adapter');
  const before = plain(h.project), snapshots = h.calls.snapshots;
  try { await h.adapter[action](value); } catch (_) { /* A rejection may throw or return false; neither may mutate the scene. */ }
  assert.deepEqual(plain(h.project), before, action + ' must reject the entire invalid change');
  assert.equal(h.calls.snapshots, snapshots, action + ' must not create undo entries for rejected work');
}

// Decode, URL leases and canvas pixels are the only mocked browser boundaries.
// The source's real validation, ownership checks, listeners and cleanup run in VM.
function assetMocks(h, options = {}) {
  const opened = [], revoked = [], assets = [], draws = [];
  class Asset extends EventTarget {
    constructor(kind) {
      super(); this.kind = kind; this.listeners = new Map(); this._src = ''; this.paused = false;
      this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0;
      this.readyState = 0; this.videoWidth = 0; this.videoHeight = 0; this.duration = NaN;
      this.settings = typeof options === 'function' ? options(kind, assets.length) : options; assets.push(this);
    }
    addEventListener(name, listener, value) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(listener); super.addEventListener(name, listener, value); }
    removeEventListener(name, listener, value) { this.listeners.get(name)?.delete(listener); super.removeEventListener(name, listener, value); }
    set src(value) { this._src = value; if (value && this.kind === 'image' && !this.settings.stall) queueMicrotask(() => this.finish()); }
    get src() { return this._src; }
    finish() {
      if (!this._src) return;
      if (this.settings.error) { this.dispatchEvent(new Event('error')); return; }
      const width = this.settings.width ?? 1280, height = this.settings.height ?? 720;
      if (this.kind === 'image') {
        this.complete = true; this.naturalWidth = width; this.naturalHeight = height; this.dispatchEvent(new Event('load'));
      } else {
        this.videoWidth = width; this.videoHeight = height; this.duration = this.settings.duration ?? 12;
        this.readyState = 1; this.dispatchEvent(new Event('loadedmetadata'));
        if (!this.settings.frameStall) queueMicrotask(() => { if (this._src) { this.readyState = 2; this.dispatchEvent(new Event('loadeddata')); } });
      }
    }
    load() { if (this._src && !this.settings.stall) queueMicrotask(() => this.finish()); }
    pause() { this.paused = true; }
    removeAttribute(name) { if (name === 'src') this._src = ''; }
  }
  const create = h.document.createElement.bind(h.document);
  h.document.createElement = tag => {
    if (tag === 'video') return new Asset('video');
    const element = create(tag);
    if (tag === 'canvas') {
      element.getContext = () => ({ drawImage(...args) { draws.push(args); }, clearRect() {}, getImageData() { return { data: new Uint8ClampedArray([16, 128, 48, 255]) }; } });
      element.toDataURL = () => 'data:image/png;base64,bW9jaw==';
    }
    return element;
  };
  h.context.Image = class extends Asset { constructor() { super('image'); } };
  h.context.URL = { createObjectURL(file) { const url = 'blob:mock-' + (opened.length + 1); opened.push({ file, url }); return url; }, revokeObjectURL(url) { revoked.push(url); } };
  const Parser = h.context.window.DOMParser;
  h.context.DOMParser = class {
    parseFromString(text, type) {
      const document = new Parser().parseFromString(text, type);
      // Linkedom reports all XML nodes as XHTML; provide the namespace inheritance
      // browsers supply, while leaving markup and attributes to its actual parser.
      const assignNamespace = (element, inherited) => {
        const namespace = element.getAttribute('xmlns') || inherited;
        Object.defineProperty(element, 'namespaceURI', { value: namespace, configurable: true });
        for (const child of element.children) assignNamespace(child, namespace);
      };
      if (document.documentElement) assignNamespace(document.documentElement, 'http://www.w3.org/2000/svg');
      return document;
    }
  };
  h.context.XMLSerializer = class { serializeToString(element) { return element.toString(); } };
  h.context.mediaStudio.ensureBgRefCanvas = () => {
    h.context.mediaStudio.bgRefCtx = { clearRect() {}, drawImage(...args) { draws.push(args); } };
  };
  return { opened, revoked, assets, draws };
}

const PHOTO = { name: 'room.png', type: 'image/png', size: 1024 };
const CLIP = { name: 'presenter.webm', type: 'video/webm', size: 4096 };

test('Simple exposes copied object and selected presenter controls without serializing private scene fields', () => {
  const h = harness();
  const first = sceneObject('First presenter', 'video_subject'), chosen = sceneObject('Chosen presenter', 'video_subject');
  first.params = { sourceMode: 'demo', keyMode: 0, similarity: 0.1 };
  chosen.params = { sourceMode: 'upload', keyMode: 6, similarity: 0.26, keyColor: '#112233',
    _customImgEl: { src: 'PRIVATE_ASSET_HANDLE' }, sourceUrl: 'PRIVATE_MEDIA_URL', apiKey: 'PRIVATE_CREDENTIAL' };
  h.project.objects.push(first, chosen); h.context.selectedObjId = chosen.id;
  h.context.geminiStudio.iterHistory = [{ label: 'Measured comparison', thumb: '', score: 63.2, critique: 'Move the left wall', rawResponse: 'PRIVATE_PROVIDER_RESPONSE' }];
  const before = plain(h.project), state = h.adapter.getState();
  assert.equal(state.selection.id, chosen.id); assert.equal(state.presenter.id, chosen.id);
  assert.equal(state.presenter.keyMode, 6); assert.equal(state.presenter.similarity, 0.26);
  assert.equal(state.history[0].score, 63.2); assert.equal(state.history[0].critique, 'Move the left wall');
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE_/);
  state.selection.pos[0] = 99; state.selection.rot[1] = 99; state.selection.scale[2] = 99;
  state.presenter.similarity = 99; state.history[0].critique = 'UI changed its copy';
  assert.deepEqual(plain(h.project), before); assert.equal(h.context.geminiStudio.iterHistory[0].critique, 'Move the left wall');
  assert.equal(h.calls.camera.length + h.calls.videoConstraints.length + h.calls.snapshots + h.calls.subjects + h.calls.demos, 0);
});

test('configurable refinement passes remain bounded and are used by both rebuild and non-destructive refine', async () => {
  const h = harness(); const before = plain(h.project);
  assert.equal(h.adapter.getState().refinePasses, 3);
  h.adapter.refinePasses(1); await h.adapter.build();
  h.adapter.refinePasses(2); await h.adapter.refine();
  assert.deepEqual(plain(h.calls.builds), [[1, '', { rebuild: true }], [2]]);
  for (const value of [0, 4, 1.5, NaN, Infinity, '2', null]) {
    try { h.adapter.refinePasses(value); } catch (_) {}
    assert.equal(h.adapter.getState().refinePasses, 2);
  }
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
});

test('comparison wipe changes display state within its bounds without changing the room or fetching images', () => {
  const h = harness(); const before = plain(h.project);
  h.adapter.compare(); assert.equal(h.adapter.getState().compareActive, true);
  h.adapter.comparePosition(0.25); assert.equal(h.adapter.getState().comparePosition, 0.25);
  assert.equal(h.context.twoFrameSetStudio.refComparePos, 0.25);
  for (const value of [0, 1, -1, 0.96, NaN, Infinity, '0.4']) {
    try { h.adapter.comparePosition(value); } catch (_) {}
    assert.equal(h.adapter.getState().comparePosition, 0.25);
  }
  assert.ok(h.calls.actions.includes('syncCompare')); assert.deepEqual(plain(h.project), before);
  assert.equal(h.calls.snapshots + h.calls.builds.length + h.calls.direct.length, 0);
});

test('room calibration opens from Simple only when the existing room and renderer are available', () => {
  for (const options of [{}, { capture: false }, { renderer: false }]) {
    const h = harness(options), before = plain(h.project);
    h.context.simpleWorkspace = { refresh() {}, setMode(mode) { h.calls.actions.push(['mode', mode]); } };
    h.adapter.calibrateRoom();
    assert.equal(h.calls.actions.filter(action => action === 'calibration').length, !Object.keys(options).length ? 1 : 0);
    assert.equal(h.calls.actions.filter(action => Array.isArray(action) && action[0] === 'mode').length, 0);
    assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots + h.calls.subjects + h.calls.demos, 0);
  }
});

test('fine object settings apply one atomic undoable change to only the chosen object', () => {
  const h = harness(); h.context.selectedObjId = 'Lamp';
  const before = plain(h.project.objects), change = { name: 'Reading lamp', posX: -4.5, posY: 0, posZ: 3,
    rotX: -90, rotY: 180, rotZ: 0, scaleX: 0.05, scaleY: 1.2, scaleZ: 12,
    color: '#abcdef', roughness: 0.04, metallic: 0, opacity: 0.5, visible: false };
  h.adapter.objectSettings(change);
  const lamp = h.project.objects[1];
  assert.equal(lamp.name, change.name); assert.deepEqual(plain(lamp.pos), [-4.5, 0, 3]);
  assert.deepEqual(plain(lamp.rot), [-90, 180, 0]); assert.deepEqual(plain(lamp.scale), [0.05, 1.2, 12]);
  assert.equal(lamp.material.color, '#abcdef'); assert.equal(lamp.material.roughness, 0.04);
  assert.equal(lamp.material.metallic, 0); assert.equal(lamp.material.opacity, 0.5); assert.equal(lamp.visible, false);
  assert.deepEqual(plain(h.project.objects[0]), before[0]); assert.deepEqual(plain(h.project.objects[2]), before[2]);
  assert.equal(h.project.trackMuted.Lamp, true); assert.equal(h.calls.snapshots, 1);
  assert.deepEqual(plain(h.context.undoStack[0].objects), before);
  assert.equal(h.calls.camera.length + h.calls.builds.length + h.calls.direct.length, 0);
});

test('invalid or mixed object settings cannot partially mutate a scene or write forbidden fields', async () => {
  const h = harness();
  for (const value of [{ posX: 2, id: 'hijacked' }, { posY: Infinity }, { rotZ: 181 }, { scaleX: 0 },
    { posX: '2' }, { color: '#fff' }, { metallic: -1 }, { opacity: 1.01 }, { roughness: NaN },
    { visible: 1 }, { name: '' }, { name: 'x'.repeat(101) }, { params: { sourceMode: 'webcam' } }]) await rejectedWithoutMutation(h, 'objectSettings', value);
  h.context.selectedObjId = 'missing'; await rejectedWithoutMutation(h, 'objectSettings', { posX: 2 });
  assert.equal(h.calls.camera.length + h.calls.subjects + h.calls.demos, 0);
});

test('presenter settings use the chosen presenter and preserve its source and all unrelated scene objects', () => {
  const h = harness(), first = sceneObject('First', 'video_subject'), chosen = sceneObject('Chosen', 'video_subject');
  first.params = { sourceMode: 'demo', keyMode: 3 }; chosen.params = { sourceMode: 'upload', keyMode: 6, src: 'local-media' };
  h.project.objects.push(first, chosen); h.context.selectedObjId = chosen.id;
  const before = plain(h.project.objects); h.adapter.presenterSettings({ keyMode: 5, keyColor: '#123456', similarity: 0.3,
    choke: -0.1, exposure: 1.25, groundShadow: true, billboard: false, flipX: true, matteView: false });
  assert.equal(chosen.params.sourceMode, 'upload'); assert.equal(chosen.params.src, 'local-media');
  assert.equal(chosen.params.keyMode, 5); assert.equal(chosen.params.choke, -0.1); assert.equal(chosen.params.billboard, false);
  assert.deepEqual(plain(h.project.objects.slice(0, -1)), before.slice(0, -1));
  assert.equal(h.calls.snapshots, 1); assert.equal(h.calls.subjects + h.calls.demos + h.calls.camera.length, 0);
});

test('presenter controls reject unsupported sources, malformed settings and implicit demo creation', async () => {
  const h = harness();
  await rejectedWithoutMutation(h, 'presenterSettings', { keyMode: 0 });
  for (const action of ['sampleKey', 'cleanPlate', 'autoBlend', 'frame']) await rejectedWithoutMutation(h, 'presenterAction', action);
  assert.equal(h.calls.subjects + h.calls.demos + h.calls.camera.length, 0);
  const presenter = sceneObject('Uploaded', 'video_subject'); presenter.params = { sourceMode: 'upload', keyMode: 6 };
  h.project.objects.push(presenter); h.context.selectedObjId = presenter.id;
  for (const value of [{ keyMode: 7 }, { keyMode: 1.5 }, { sourceMode: 'webcam' }, { similarity: 0.2, keyColor: 'red' },
    { smoothness: 0 }, { choke: 0.26 }, { lightWrap: 1.41 }, { width: 0 }, { flipX: 'true' }]) await rejectedWithoutMutation(h, 'presenterSettings', value);
  await rejectedWithoutMutation(h, 'presenterAction', 'unknown');
  assert.equal(h.calls.subjects + h.calls.demos + h.calls.camera.length, 0);
});

test('replacing one reference validates locally, preserves the other frame and carries truthful provenance', async () => {
  const h = harness(), two = h.context.twoFrameSetStudio, before = plain(h.project), frameB = two.frameB;
  two.frameProvenance.frameSources = ['camera', 'video'];
  assert.equal(await h.adapter.importFrame('A', PHOTO), true);
  assert.equal(two.frameA.id, PHOTO.name); assert.equal(two.frameB, frameB);
  assert.deepEqual(plain(two.frameProvenance.frameSources), ['photo', 'video']);
  assert.equal(h.calls.decodes[0].file, PHOTO); assert.ok(h.calls.decodes[0].signal instanceof AbortSignal);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
  assert.equal(h.calls.providers.length + h.calls.camera.length + h.calls.videoConstraints.length + h.calls.builds.length, 0);
});

test('malformed reference and artwork files are rejected before decoding or canceling current work', async () => {
  const h = harness(), old = new AbortController(); h.context.roomSetWizard.loadController = old;
  for (const file of [null, { ...PHOTO, size: 0 }, { ...PHOTO, size: NaN }, { ...PHOTO, size: 20 * 1024 * 1024 + 1 },
    { ...PHOTO, type: 'image/svg+xml' }, { ...PHOTO, type: 'text/html' }]) {
    assert.equal(await h.adapter.importFrame('A', file), false); assert.equal(await h.adapter.uploadArtwork(file), false);
  }
  assert.equal(await h.adapter.importFrame('C', PHOTO), false);
  assert.equal(h.calls.decodes.length + h.calls.providers.length + h.calls.snapshots, 0); assert.equal(old.signal.aborted, false);
});

test('a newer reference selection supersedes an older decode without losing its lock or changing the other frame', async () => {
  const h = harness(), pending = [], two = h.context.twoFrameSetStudio, originalA = two.frameA;
  h.context.roomSetWizard.decodePhoto = (file, signal) => new Promise(resolve => { pending.push({ file, signal, resolve }); });
  const old = h.adapter.importFrame('A', PHOTO), latest = h.adapter.importFrame('B', { ...PHOTO, name: 'new.png' });
  assert.equal(pending[0].signal.aborted, true); const current = h.context.roomSetWizard.loadController;
  pending[0].resolve({ id: 'stale' }); assert.equal(await old, false); assert.equal(h.context.roomSetWizard.loadController, current);
  const accepted = { id: 'latest' }; pending[1].resolve(accepted); assert.equal(await latest, true);
  assert.equal(two.frameA, originalA); assert.equal(two.frameB, accepted); assert.equal(h.calls.frames.length, 1);
  assert.equal(h.context.roomSetWizard.loadController, null);
});

test('a reference decode cannot attach to a replacement project or supersede changed references', async () => {
  for (const change of ['project', 'references']) {
    const h = harness(); let release;
    h.context.roomSetWizard.decodePhoto = () => new Promise(resolve => { release = resolve; });
    const pending = h.adapter.importFrame('A', PHOTO), before = h.context.twoFrameSetStudio.frameA;
    if (change === 'project') h.context.project = plain(h.project); else h.context.twoFrameSetStudio.frameRevision++;
    release({ id: 'stale' }); assert.equal(await pending, false); assert.equal(h.context.twoFrameSetStudio.frameA, before);
    assert.equal(h.calls.frames.length + h.calls.snapshots + h.calls.providers.length, 0);
  }
});

test('local artwork upload commits only its decoded image and never enables remote processing', async () => {
  const h = harness(); assert.equal(await h.adapter.uploadArtwork(PHOTO), true);
  const applied = h.calls.actions.find(action => Array.isArray(action) && action[0] === 'wallArt');
  assert.equal(applied[1].id, PHOTO.name); assert.equal(applied[2], PHOTO.name);
  assert.equal(h.calls.providers.length + h.calls.camera.length + h.calls.builds.length + h.calls.direct.length, 0);
  const noRoom = harness({ capture: false }); assert.equal(await noRoom.adapter.uploadArtwork(PHOTO), false);
  assert.equal(noRoom.calls.decodes.length + noRoom.calls.demos, 0);
});

test('pending artwork cannot replace a newer target, edited object, reference pair or project', async () => {
  for (const change of ['selection', 'objects', 'references', 'project', 'preset']) {
    const h = harness(); let release;
    h.context.roomSetWizard.decodePhoto = () => new Promise(resolve => { release = resolve; });
    const pending = h.adapter.uploadArtwork(PHOTO);
    if (change === 'selection') h.context.selectedObjId = 'Lamp';
    if (change === 'objects') h.project.objects[0].pos[0] = 4;
    if (change === 'references') h.context.twoFrameSetStudio.frameRevision++;
    if (change === 'project') h.context.project = plain(h.project);
    if (change === 'preset') h.adapter.wallArt('ocean');
    release({ id: 'stale-artwork' }); assert.equal(await pending, false, change);
    const applied = h.calls.actions.filter(action => Array.isArray(action) && action[0] === 'wallArt');
    assert.deepEqual(plain(applied), change === 'preset' ? [['wallArt', 'ocean']] : []);
    assert.equal(h.calls.providers.length + h.calls.snapshots, 0);
  }
});

test('AI artwork requires explicit availability and never substitutes a generic preset after refusal or failure', async () => {
  const h = harness(); const before = plain(h.project);
  assert.equal(await h.adapter.customArtwork('An ocean view'), false); assert.equal(h.calls.providers.length, 0);
  h.context.geminiStudio.isConnected = () => true;
  for (const text of ['', ' '.repeat(10), 'x'.repeat(801), { prompt: 'bad type' }]) assert.equal(await h.adapter.customArtwork(text), false);
  assert.equal(h.calls.providers.length, 0);
  assert.equal(await h.adapter.customArtwork('An ocean view'), false);
  assert.equal(h.calls.providers.length, 1); assert.ok(h.calls.providers[0].signal instanceof AbortSignal);
  assert.equal(h.calls.providers[0].jsonMode, true); assert.equal(h.calls.providers[0].images, undefined);
  assert.equal(h.calls.actions.filter(action => Array.isArray(action) && action[0] === 'wallArt').length, 0);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
});

test('AI artwork rasterizes a bounded drawing, strips executable or remote attributes and releases its SVG URL', async () => {
  const h = harness(), assets = assetMocks(h); h.context.geminiStudio.isConnected = () => true;
  h.context.geminiStudio.callGemini = async request => {
    h.calls.providers.push(request);
    return { title: 'Ocean drawing', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 360" onload="alert(1)"><rect width="512" height="360" fill="#123456" onclick="alert(1)" href="https://attacker.invalid/pixel"/><path d="M0 180L512 180" stroke="url(https://attacker.invalid/x)"/></svg>' };
  };
  assert.equal(await h.adapter.customArtwork('Ocean illustration'), true);
  const applied = h.calls.actions.find(action => Array.isArray(action) && action[0] === 'wallArt');
  assert.equal(applied[1].width, 512); assert.equal(applied[1].height, 360); assert.equal(applied[2], 'Ocean drawing');
  assert.equal(assets.opened.length, 1); assert.deepEqual(assets.revoked, [assets.opened[0].url]);
  const safeMarkup = await assets.opened[0].file.text();
  assert.doesNotMatch(safeMarkup, /onclick|onload|href|attacker|alert\(/); assert.match(safeMarkup, /#123456/);
  assert.equal(assets.assets[0].src, ''); assert.ok([...assets.assets[0].listeners.values()].every(listeners => listeners.size === 0));
});

test('unsupported AI drawings cannot execute, fetch external images or change existing artwork', async () => {
  for (const svg of ['<svg><script>alert(1)</script></svg>', '<svg><image href="https://attacker.invalid/pixel"/></svg>',
    '<svg><foreignObject><div>HTML</div></foreignObject></svg>', '<!DOCTYPE svg><svg/>', '<svg><animate/></svg>', 'x'.repeat(100001)]) {
    const h = harness(), assets = assetMocks(h); h.context.geminiStudio.isConnected = () => true;
    h.context.geminiStudio.callGemini = async () => ({ svg });
    assert.equal(await h.adapter.customArtwork('A simple drawing'), false);
    assert.equal(assets.opened.length, 0); assert.equal(h.calls.actions.filter(action => Array.isArray(action) && action[0] === 'wallArt').length, 0);
  }
});

test('late AI artwork cannot cross a reference replacement or an explicit cancellation', async () => {
  for (const cancel of [false, true]) {
    const h = harness(), assets = assetMocks(h); let finish, signal;
    h.context.geminiStudio.isConnected = () => true;
    h.context.geminiStudio.callGemini = request => { signal = request.signal; return new Promise(resolve => { finish = resolve; }); };
    const pending = h.adapter.customArtwork('Ocean painting');
    if (cancel) h.adapter.cancel(); else h.context.twoFrameSetStudio.frameRevision++;
    finish({ svg: '<svg><rect width="512" height="360"/></svg>' }); assert.equal(await pending, false);
    if (cancel) assert.equal(signal.aborted, true);
    assert.equal(assets.opened.length, 0); assert.equal(h.calls.actions.filter(action => Array.isArray(action) && action[0] === 'wallArt').length, 0);
  }
});

test('presenter image and video uploads decode locally before one undoable source commit with clip audio muted', async () => {
  for (const file of [PHOTO, CLIP]) {
    const h = harness(), assets = assetMocks(h), before = plain(h.project.objects);
    assert.equal(await h.adapter.uploadPresenter(file), true);
    assert.deepEqual(plain(h.project.objects.filter(object => object.type !== 'video_subject')), before);
    const subject = h.project.objects.find(object => object.type === 'video_subject');
    assert.equal(subject.params.sourceMode, 'footage'); assert.equal(subject.params.keyMode, 3);
    const entry = h.context.mediaStudio.uploadedMap.get(subject.params.mediaId);
    assert.equal(entry.el, assets.assets[0]); assert.equal(entry.kind, file === CLIP ? 'video' : 'image');
    if (file === CLIP) { assert.equal(entry.el.muted, true); assert.equal(entry.el.loop, true); }
    assert.equal(h.calls.snapshots, 1); assert.equal(h.adapter.getState().presenterLoading, false);
    assert.equal(assets.revoked.length, 0, 'committed media keeps its local URL for playback and undo');
    assert.equal(h.calls.camera.length + h.calls.providers.length + h.calls.subjects + h.calls.demos, 0);
  }
});

test('presenter file type, size and renderer checks run before allocating decoders or object URLs', async () => {
  const h = harness(), assets = assetMocks(h);
  for (const file of [null, { ...PHOTO, type: 'image/svg+xml' }, { ...PHOTO, size: 0 }, { ...PHOTO, size: NaN },
    { ...PHOTO, size: 20 * 1024 * 1024 + 1 }, { ...CLIP, size: 128 * 1024 * 1024 + 1 }, { ...CLIP, type: 'video/unknown' }]) assert.equal(await h.adapter.uploadPresenter(file), false);
  h.context.engine.ok = false; assert.equal(await h.adapter.uploadPresenter(PHOTO), false);
  assert.equal(assets.opened.length + assets.assets.length + h.calls.snapshots, 0);
});

test('failed, oversized, stalled and excessively long presenter media clean up without changing the scene', async () => {
  for (const [file, options] of [[PHOTO, { error: true }], [PHOTO, { width: 8193 }], [PHOTO, { width: 5000, height: 5000 }],
    [CLIP, { duration: 601 }], [CLIP, { duration: Infinity }], [CLIP, { width: 0 }], [CLIP, { frameStall: true }], [PHOTO, { stall: true }]]) {
    const h = harness(), assets = assetMocks(h, options), before = plain(h.project);
    assert.equal(await h.adapter.uploadPresenter(file), false, JSON.stringify(options));
    assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0); assert.equal(h.context.mediaStudio.uploadedMap.size, 0);
    assert.deepEqual(assets.revoked, [assets.opened[0].url]); assert.equal(assets.assets[0].src, '');
    assert.equal(h.adapter.getState().presenterLoading, false);
    assert.ok([...assets.assets[0].listeners.values()].every(listeners => listeners.size === 0));
    if (file === CLIP) assert.equal(assets.assets[0].paused, true);
  }
});

test('a presenter decode cannot attach to changed selection, edited presenter or replaced project', async () => {
  for (const change of ['selection', 'presenter', 'project']) {
    const h = harness(), assets = assetMocks(h, { stall: true }), subject = sceneObject('Existing presenter', 'video_subject');
    subject.params = { sourceMode: 'demo', keyMode: 3 }; h.project.objects.push(subject); h.context.selectedObjId = subject.id;
    const pending = h.adapter.uploadPresenter(PHOTO);
    if (change === 'selection') h.context.selectedObjId = 'Lamp';
    if (change === 'presenter') subject.params.keyMode = 6;
    if (change === 'project') h.context.project = plain(h.project);
    const before = plain(h.project); assets.assets[0].finish(); assert.equal(await pending, false);
    assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
    assert.deepEqual(assets.revoked, [assets.opened[0].url]); assert.equal(h.context.mediaStudio.uploadedMap.size, 0);
  }
});

test('a superseded presenter upload releases only its own media and cannot unlock or overwrite the current request', async () => {
  const h = harness(), assets = assetMocks(h, { stall: true });
  const old = h.adapter.uploadPresenter(PHOTO), latest = h.adapter.uploadPresenter({ ...PHOTO, name: 'new-presenter.png' });
  assert.equal(await old, false); assert.equal(h.adapter.getState().presenterLoading, true);
  assert.deepEqual(assets.revoked, [assets.opened[0].url]); assert.equal(assets.assets[0].src, '');
  assets.assets[1].finish(); assert.equal(await latest, true); assert.equal(h.adapter.getState().presenterLoading, false);
  assert.equal(h.project.objects.find(object => object.type === 'video_subject').name, 'new-presenter');
  assert.equal(h.context.mediaStudio.uploadedMap.size, 1); assert.equal(h.calls.snapshots, 1);
  assert.equal(assets.assets[1].src, assets.opened[1].url);
});

test('presenter background sampling reads the selected uploaded source instead of an active unrelated camera', () => {
  const h = harness({ webcam: true }), assets = assetMocks(h);
  const webcam = sceneObject('Webcam presenter', 'video_subject'), chosen = sceneObject('Uploaded presenter', 'video_subject');
  webcam.params = { sourceMode: 'webcam', keyMode: 6 }; chosen.params = { sourceMode: 'footage', mediaId: 'chosen-media', keyMode: 3 };
  const image = { complete: true, naturalWidth: 1280, naturalHeight: 720 };
  h.context.mediaStudio.uploadedMap.set('chosen-media', { kind: 'image', el: image });
  h.project.objects.push(webcam, chosen); h.context.selectedObjId = chosen.id;
  assert.equal(h.adapter.presenterAction('sampleKey'), true); assert.equal(assets.draws[0][0], image);
  assert.equal(chosen.params.keyColor, '#108030'); assert.equal(chosen.params.keyMode, 0); assert.equal(webcam.params.keyMode, 6);
  assert.equal(h.adapter.presenterAction('cleanPlate'), true); assert.equal(assets.draws[1][0], image);
  assert.equal(h.context.mediaStudio.hasBgRef, true); assert.equal(chosen.params.keyMode, 4);
  assert.equal(h.calls.subjects + h.calls.demos + h.calls.camera.length, 0);
  image.complete = false; const before = plain(h.project), snapshots = h.calls.snapshots;
  assert.equal(h.adapter.presenterAction('sampleKey'), false); assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, snapshots);
});

test('clean-room keying requires a plate from the same media source and current project', () => {
  const h = harness(), one = sceneObject('One', 'video_subject'), two = sceneObject('Two', 'video_subject');
  one.params = { sourceMode: 'footage', mediaId: 'one', keyMode: 3 }; two.params = { sourceMode: 'footage', mediaId: 'two', keyMode: 3 };
  h.project.objects.push(one, two); h.context.selectedObjId = two.id;
  const before = plain(h.project); assert.equal(h.adapter.presenterSettings({ keyMode: 4 }), false);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
  h.context.mediaStudio.hasBgRef = true; h.context.mediaStudio.rememberBackgroundFor(one);
  assert.equal(h.adapter.getState().presenter.hasCleanPlate, false); assert.equal(h.adapter.presenterSettings({ keyMode: 4 }), false);
  h.context.selectedObjId = one.id; assert.equal(h.adapter.getState().presenter.hasCleanPlate, true);
  assert.equal(h.adapter.presenterSettings({ keyMode: 4 }), true); assert.equal(one.params.keyMode, 4); assert.equal(two.params.keyMode, 3);
  assert.equal(h.calls.snapshots, 1); h.context.project = plain(h.project);
  assert.equal(h.adapter.getState().presenter.hasCleanPlate, false);
  assert.equal(h.adapter.presenterSettings({ keyMode: 4 }), false); assert.equal(h.calls.snapshots, 1);
});

test('a webcam restart invalidates its earlier background plate even when the selected presenter is unchanged', () => {
  const h = harness({ webcam: true }), subject = sceneObject('Webcam', 'video_subject');
  subject.params = { sourceMode: 'webcam', keyMode: 6 }; h.project.objects.push(subject); h.context.selectedObjId = subject.id;
  h.context.mediaStudio.hasBgRef = true; h.context.mediaStudio.rememberBackgroundFor(subject);
  assert.equal(h.adapter.getState().presenter.hasCleanPlate, true);
  h.context.mediaStudio.webcamRequestSequence++;
  assert.equal(h.adapter.getState().presenter.hasCleanPlate, false); assert.equal(h.adapter.presenterSettings({ keyMode: 4 }), false);
  assert.equal(subject.params.keyMode, 6); assert.equal(h.calls.snapshots, 0);
});

test('scene playback uses the existing transport without acquiring media or replacing the scene', () => {
  const h = harness(), before = plain(h.project); h.adapter.playback();
  assert.equal(h.calls.actions.filter(action => action === 'btn-play').length, 1); assert.deepEqual(plain(h.project), before);
  assert.equal(h.calls.camera.length + h.calls.videoConstraints.length + h.calls.subjects + h.calls.demos + h.calls.snapshots, 0);
});

test('dictation requests speech only on demand and returns a bounded draft without executing a command', async () => {
  const h = harness(), requests = [];
  h.context.window.SpeechRecognition = class {
    constructor() { requests.push(this); this.starts = 0; this.stops = 0; }
    start() { this.starts++; } abort() { this.stops++; }
  };
  assert.equal(h.adapter.getState().voiceSupported, true); assert.equal(requests.length, 0);
  const before = plain(h.project), pending = h.adapter.dictate();
  assert.equal(h.adapter.getState().listening, true); assert.equal(requests[0].starts, 1);
  requests[0].onresult({ results: [[{ transcript: '  Make this room warmer  ' }]] });
  assert.equal(await pending, 'Make this room warmer'); assert.equal(h.adapter.getState().listening, false);
  assert.equal(requests[0].onresult, null); assert.equal(requests[0].onend, null); assert.equal(requests[0].stops, 1);
  const long = h.adapter.dictate(); requests[1].onresult({ results: [[{ transcript: 'x'.repeat(1600) }]] }); assert.equal((await long).length, 1500);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.direct.length + h.calls.camera.length + h.calls.providers.length + h.calls.snapshots, 0);
});

test('unsupported, failed and canceled speech never dispatch edits or let an old recognition finish a newer session', async () => {
  const h = harness(); assert.equal(await h.adapter.dictate(), ''); const requests = [];
  h.context.window.SpeechRecognition = class { constructor() { requests.push(this); } start() {} abort() {} };
  const old = h.adapter.dictate(), staleResult = requests[0].onresult;
  h.adapter.stopDictation(); assert.equal(await old, '');
  const latest = h.adapter.dictate(); staleResult({ results: [[{ transcript: 'Old command' }]] });
  assert.equal(h.adapter.getState().listening, true);
  requests[1].onerror({ error: 'not-allowed' }); assert.equal(await latest, ''); assert.equal(h.adapter.getState().listening, false);
  h.context.window.SpeechRecognition = class { start() { throw new Error('Permission denied'); } abort() {} };
  assert.equal(await h.adapter.dictate(), ''); assert.equal(h.adapter.getState().listening, false);
  assert.equal(h.calls.direct.length + h.calls.camera.length + h.calls.providers.length + h.calls.snapshots, 0);
});

test('lens presets use aspect-correct clamped vertical FOV while selected-object autofocus preserves composition', () => {
  const h = harness();
  for (const [aspect, mm] of [['16:9', 24], ['9:16', 50], ['16:9', 85]]) {
    h.project.meta.aspect = aspect; const [w, height] = aspect.split(':').map(Number);
    const expected = Math.max(18, Math.min(90, 2 * Math.atan((36 / (w / height)) / (2 * mm)) * 180 / Math.PI));
    h.adapter.lens(mm); assert.ok(Math.abs(h.project.camera.fov - expected) < 1e-8);
  }
  const count = h.calls.actions.length; for (const value of [0, 10, 200, '50', NaN]) h.adapter.lens(value);
  assert.equal(h.calls.actions.length, count);
  const camera = plain(h.project.camera), objects = plain(h.project.objects), focusDist = h.project.post.focusDist;
  assert.equal(h.adapter.focusSelected(), true); assert.equal(h.project.post.autoFocus, true); assert.equal(h.project.post.focusDist, focusDist);
  assert.deepEqual(plain(h.project.camera), camera); assert.deepEqual(plain(h.project.objects), objects);
  assert.equal(h.project.trackMuted.post, true); assert.equal(h.calls.snapshots, 1);
  h.context.selectedObjId = 'missing'; assert.equal(h.adapter.focusSelected(), false); assert.equal(h.calls.snapshots, 1);
});

test('touch walkthrough taps move only within the existing room and leave held keys and scene objects unchanged', () => {
  const h = harness(), walk = h.context.walkMode, before = plain(h.project.objects);
  assert.equal(h.adapter.walkStep('forward'), false); h.adapter.walk(true); walk.keys.add('w');
  const original = [...walk.pos]; assert.equal(h.adapter.walkStep('forward'), true);
  assert.ok(Math.abs(walk.pos[2] - (original[2] - 0.24)) < 1e-9); assert.deepEqual([...walk.keys], ['w']);
  h.project.envStage.architecture = 'room_box'; h.project.envStage.walkBounds = true;
  walk.pos = [100, 100, 100]; h.adapter.walkStep('right');
  assert.ok(Math.abs(walk.pos[0]) < h.project.envStage.width); assert.ok(Math.abs(walk.pos[2]) < h.project.envStage.depth);
  assert.ok(walk.pos[1] < h.project.envStage.height); assert.deepEqual([...walk.keys], ['w']);
  const bounded = [...walk.pos]; assert.equal(h.adapter.walkStep('teleport'), false); assert.deepEqual(plain(walk.pos), bounded);
  h.setCapture(null); assert.equal(h.adapter.walkStep('left'), false); assert.deepEqual(plain(walk.pos), bounded);
  assert.deepEqual(plain(h.project.objects), before); assert.equal(h.calls.snapshots + h.calls.subjects + h.calls.demos, 0);
});

test('workspace adapter construction and metadata reads preserve the existing project and never activate services', () => {
  const h = harness(); const before = plain(h.project);
  const state = h.adapter.getState();
  assert.equal(state.title, before.meta.title);
  assert.deepEqual(plain(h.project), before);
  assert.equal(h.calls.camera.length + h.calls.videoConstraints.length + h.calls.subjects + h.calls.demos + h.calls.snapshots, 0);
  assert.equal(h.calls.builds.length + h.calls.direct.length, 0);
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE_VALUE_MUST_STAY_OUT_OF_UI_STATE/);
});

test('workspace state reads follow project replacement and do not retain mutable project references', () => {
  const h = harness(); const first = h.adapter.getState();
  h.context.project = { ...plain(h.project), meta: { ...h.project.meta, title: 'Loaded scene' }, objects: [sceneObject('New chair')] };
  h.context.selectedObjId = 'New chair'; const second = h.adapter.getState();
  assert.equal(first.title, 'Keep my edited set'); assert.equal(second.title, 'Loaded scene');
  assert.equal(second.objects.length, 1); assert.equal(second.selectedId, 'New chair');
  second.objects[0].name = 'UI mutation'; second.camera.fov = 1;
  assert.equal(h.project.objects[0].name, 'New chair'); assert.equal(h.project.camera.fov, 44);
});

test('workspace getter tolerates missing optional scene state without creating environment defaults', () => {
  const h = harness({ capture: false, frames: false }); delete h.project.envStage;
  h.context.ensureEnvStageState = () => { throw new Error('Metadata must not initialize scene state'); };
  const before = plain(h.project), state = h.adapter.getState();
  assert.equal(state.hasRoom, false); assert.equal(state.hasFrames, false); assert.equal(state.spaciousness, 1);
  assert.deepEqual(plain(h.project), before);
});

test('camera startup preserves every ordinary scene object and requests no audio or demo fallback by default', async () => {
  const h = harness({ capture: false }); const before = plain(h.project.objects);
  await h.adapter.startCamera();
  assert.deepEqual(plain(h.project.objects.filter(o => o.type !== 'video_subject')), before);
  assert.equal(h.project.objects.filter(o => o.type === 'video_subject').length, 1);
  assert.equal(h.calls.camera.length, 1); assert.equal(h.calls.camera[0].opts.audio, false);
  assert.equal(h.calls.camera[0].opts.noDemoFallback, true); assert.equal(h.calls.camera[0].opts.skipAutoCalibrate, true);
  assert.equal(h.calls.demos + h.calls.builds.length + h.calls.direct.length, 0);
  assert.equal(h.adapter.getState().cameraPending, false);
});

for (const options of [{ cameraFailure: true }, { frameFailure: true }]) test(`camera ${Object.keys(options)[0]} leaves all scene data unchanged and cleans up`, async () => {
  const h = harness(options); const before = plain(h.project);
  await h.adapter.startCamera();
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.demos, 0);
  assert.equal(h.calls.snapshots, 0); assert.ok(h.calls.stops >= 1);
  assert.equal(h.adapter.getState().cameraPending, false); assert.equal(h.adapter.getState().webcamActive, false);
});

test('microphone access occurs only after explicit audio opt-in to camera startup', async () => {
  const h = harness(); await h.adapter.startCamera({ audio: true });
  assert.equal(h.calls.camera[0].opts.audio, true);
});

test('camera startup is blocked before hardware access when the renderer is unavailable', async () => {
  const h = harness({ renderer: false }); const before = plain(h.project); await h.adapter.startCamera();
  assert.equal(h.calls.camera.length, 0); assert.deepEqual(plain(h.project), before);
});

test('a project replacement during asynchronous camera startup cannot receive the old presenter', async () => {
  const h = harness(); let release;
  h.context.mediaStudio.startWebcam = async () => { await new Promise(resolve => { release = resolve; }); h.context.mediaStudio.webcamActive = true; return true; };
  const pending = h.adapter.startCamera();
  assert.equal(h.adapter.getState().cameraPending, true);
  h.context.project = { ...plain(h.project), objects: [sceneObject('Replacement')] };
  const before = plain(h.project); release(); await pending;
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
  assert.equal(h.context.mediaStudio.webcamActive, false);
});

test('stopping a pending camera setup prevents a delayed permission result from adding a presenter', async () => {
  const h = harness(); let release;
  // The real media method independently tests its ownership callback before
  // publishing a stream; the lifecycle suite below exercises those boundaries.
  h.context.mediaStudio.startWebcam = async (subject, device, options) => {
    await new Promise(resolve => { release = resolve; });
    assert.equal(typeof options.isCurrent, 'function');
    if (!options.isCurrent()) return false;
    h.context.mediaStudio.webcamActive = true; return true;
  };
  const before = plain(h.project), pending = h.adapter.startCamera();
  h.adapter.stopCamera(); release(); await pending;
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
  assert.equal(h.context.mediaStudio.webcamActive, false); assert.equal(h.adapter.getState().cameraPending, false);
});

test('cancelled camera setup can be retried immediately and the old completion cannot clear the new request', async () => {
  const h = harness(), completions = [];
  h.context.mediaStudio.startWebcam = () => new Promise(resolve => { completions.push(resolve); });
  const before = plain(h.project.objects), oldRequest = h.adapter.startCamera();
  h.adapter.stopCamera();
  assert.equal(h.adapter.getState().cameraPending, false);
  const nextRequest = h.adapter.startCamera();
  assert.equal(completions.length, 2); assert.equal(h.adapter.getState().cameraPending, true);
  const stopsAfterCancellation = h.calls.stops;
  completions[0](false); await oldRequest;
  assert.equal(h.adapter.getState().cameraPending, true);
  assert.equal(h.calls.stops, stopsAfterCancellation);
  h.context.mediaStudio.webcamActive = true; h.context.mediaStudio.webcamStream = h.mountedStream;
  completions[1](true); await nextRequest;
  assert.equal(h.adapter.getState().cameraPending, false); assert.equal(h.adapter.getState().webcamActive, true);
  assert.deepEqual(plain(h.project.objects.filter(object => object.type !== 'video_subject')), before);
  assert.equal(h.project.objects.filter(object => object.type === 'video_subject').length, 1);
});

test('a newer Full editor camera request supersedes simple workspace setup without being stopped by the old result', async () => {
  const h = harness(); let complete;
  h.context.mediaStudio.startWebcam = () => {
    h.context.mediaStudio.webcamRequestSequence++;
    return new Promise(resolve => { complete = resolve; });
  };
  const before = plain(h.project), oldRequest = h.adapter.startCamera();
  const nextStream = { id: 'Full editor camera' };
  h.context.mediaStudio.webcamRequestSequence++;
  h.context.mediaStudio.webcamStream = nextStream; h.context.mediaStudio.webcamActive = true;
  complete(false); await oldRequest;
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots + h.calls.stops, 0);
  assert.equal(h.context.mediaStudio.webcamStream, nextStream); assert.equal(h.adapter.getState().webcamActive, true);
  assert.equal(h.adapter.getState().cameraPending, false);
});

test('a superseded first-frame timeout cannot stop a newer camera or report its old failure', async () => {
  const h = harness(); let complete, entered;
  const frameWaitReached = new Promise(resolve => { entered = resolve; });
  h.context.mediaStudio.waitForVideoFrame = () => { entered(); return new Promise(resolve => { complete = resolve; }); };
  const before = plain(h.project), oldRequest = h.adapter.startCamera();
  await frameWaitReached;
  const nextStream = { id: 'New camera while waiting' };
  h.context.mediaStudio.webcamRequestSequence++;
  h.context.mediaStudio.webcamStream = nextStream; h.context.mediaStudio.webcamActive = true;
  complete(false); await oldRequest;
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots + h.calls.stops, 0);
  assert.equal(h.context.mediaStudio.webcamStream, nextStream); assert.equal(h.adapter.getState().webcamActive, true);
  assert.ok(h.calls.notifications.every(message => !message.includes('did not start')));
});

test('Frame A and B captures request video-only temporary access without creating a presenter, room or demo', async () => {
  const h = harness({ frames: false, capture: false }); const before = plain(h.project);
  await h.adapter.captureFrame('A'); const a = h.context.twoFrameSetStudio.frameA;
  assert.ok(a); assert.equal(h.context.twoFrameSetStudio.frameB, null);
  await h.adapter.captureFrame('B');
  assert.equal(h.context.twoFrameSetStudio.frameA, a); assert.notEqual(h.context.twoFrameSetStudio.frameB, a);
  assert.equal(h.calls.videoConstraints.length, 2); assert.ok(h.calls.videoConstraints.every(c => c.audio === false));
  assert.equal(h.calls.camera.length + h.calls.subjects + h.calls.demos, 0); assert.equal(h.calls.temporaryStops, 2);
  assert.equal(h.calls.temporaryPauses, 2); assert.equal(h.document.querySelectorAll('video').length, 0);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.snapshots, 0);
  assert.deepEqual(plain(h.calls.frames.at(-1).metadata.frameSources), ['camera', 'camera']);
});

test('reference capture reuses an already active camera and never stops that shared stream', async () => {
  const h = harness({ webcam: true }); await h.adapter.captureFrame('B');
  assert.equal(h.calls.videoConstraints.length, 0); assert.equal(h.calls.captures[0], h.video);
  assert.equal(h.calls.stops + h.calls.temporaryStops, 0); assert.equal(h.context.mediaStudio.webcamActive, true);
});

for (const options of [{ captureFailure: true }, { frameFailure: true }]) test(`reference capture ${Object.keys(options)[0]} never substitutes demo frames`, async () => {
  const h = harness(options); const before = plain(h.project);
  const a = h.context.twoFrameSetStudio.frameA, b = h.context.twoFrameSetStudio.frameB;
  await h.adapter.captureFrame('A');
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.frames.length + h.calls.demos + h.calls.subjects, 0);
  assert.equal(h.context.twoFrameSetStudio.frameA, a); assert.equal(h.context.twoFrameSetStudio.frameB, b);
  assert.equal(h.adapter.getState().capturePending, false); assert.equal(h.document.querySelectorAll('video').length, 0);
  if (options.frameFailure) assert.equal(h.calls.temporaryStops, 1);
});

test('a newer reference import supersedes a pending temporary-camera snapshot and releases its stream', async () => {
  const h = harness(); let release;
  h.context.navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { release = () => resolve(h.temporaryStream); });
  const pending = h.adapter.captureFrame('B');
  h.context.twoFrameSetStudio.cancelReferenceWork(); release(); await pending;
  assert.equal(h.calls.frames.length, 0); assert.equal(h.calls.temporaryStops, 1);
});

test('build and refine guard renderer, selected reference pair, existing room and active comparisons', async () => {
  const noRenderer = harness({ renderer: false }); await noRenderer.adapter.build(); await noRenderer.adapter.refine();
  assert.equal(noRenderer.calls.builds.length, 0); assert.equal(noRenderer.calls.snapshots, 0);
  const noFrames = harness({ frames: false }); await noFrames.adapter.build(); assert.equal(noFrames.calls.builds.length, 0);
  const noRoom = harness({ capture: false }); await noRoom.adapter.refine(); assert.equal(noRoom.calls.builds.length, 0);
  const busy = harness(); busy.context.geminiStudio.iterRunning = true; await busy.adapter.build(); await busy.adapter.refine(); assert.equal(busy.calls.builds.length, 0);
  const normal = harness(); await normal.adapter.build(); await normal.adapter.refine();
  assert.deepEqual(plain(normal.calls.builds), [[3, '', { rebuild: true }], [3]]);
});

test('new object controls edit one selected object, bound transforms and retain the other objects', () => {
  const h = harness(); const others = plain(h.project.objects.slice(1));
  h.adapter.objectCommand('moveLeft'); assert.equal(h.project.objects[0].pos[0], 0.75);
  h.adapter.objectCommand('moveUp'); assert.equal(h.project.objects[0].pos[1], 0.25);
  h.adapter.objectCommand('scaleUp'); assert.deepEqual(plain(h.project.objects[0].scale), [1.1, 1.1, 1.1]);
  h.adapter.objectCommand('rotateRight'); assert.equal(h.project.objects[0].rot[1], 15);
  assert.deepEqual(plain(h.project.objects.slice(1)), others);
  h.adapter.objectCommand('duplicate'); assert.equal(h.project.objects.length, 4); assert.equal(h.context.selectedObjId, 'box-copy');
  h.adapter.objectCommand('remove'); assert.equal(h.project.objects.length, 3);
  assert.deepEqual(plain(h.project.objects.slice(1)), others);
});

test('unknown object selections, commands and prop names cannot mutate scene state', () => {
  const h = harness(); const before = plain(h.project);
  h.adapter.selectObject('missing'); h.adapter.objectCommand('explode'); h.adapter.addProp('<script>');
  assert.deepEqual(plain(h.project), before); assert.equal(h.context.selectedObjId, 'Chair'); assert.equal(h.calls.snapshots, 0);
});

test('a committed room-size change records one undo snapshot while invalid and unchanged values are no-ops', () => {
  const h = harness(), before = plain(h.project);
  for (const value of [NaN, Infinity, '1.5', 0.79, 2.21, before.envStage.spaciousness]) h.adapter.spaciousness(value);
  assert.equal(h.calls.snapshots, 0); assert.deepEqual(plain(h.project), before);
  h.adapter.spaciousness(1.5);
  assert.equal(h.calls.snapshots, 1); assert.equal(h.project.envStage.spaciousness, 1.5);
  assert.deepEqual(plain(h.context.undoStack[0]), before);
  h.adapter.spaciousness(1.5); assert.equal(h.calls.snapshots, 1);
});

test('manual camera and light adapters validate values before committing, with zero blur preserved', () => {
  const h = harness(); h.adapter.camera({ dofStrength: 0, roll: 0 });
  assert.equal(h.calls.actions.at(-1)[0], 'camera'); assert.equal(h.calls.actions.at(-1)[1].dofStrength, 0);
  const before = plain(h.project); assert.throws(() => h.adapter.light({ keyIntensity: NaN }));
  assert.deepEqual(plain(h.project), before);
  h.adapter.light({ keyIntensity: 0, fillIntensity: 0, keyColor: '#112233' });
  assert.equal(h.project.lighting.keyIntensity, 0); assert.equal(h.project.lighting.fillIntensity, 0);
  assert.equal(h.project.envStage.lightMatchMode, 'off'); assert.equal(h.project.trackMuted.lighting, true);
});

test('prompt, import, undo and export actions route through the existing studio rather than a second project', async () => {
  const h = harness(); const files = [{ name: 'room.png' }];
  await h.adapter.importFiles(files); await h.adapter.direct('  add plant  ');
  await h.adapter.direct(''); await h.adapter.direct('x'.repeat(1501));
  assert.equal(h.calls.imports[0], files); assert.deepEqual(plain(h.calls.direct), [['add plant', true]]);
  h.adapter.undo(); h.adapter.redo(); assert.equal(h.calls.undos, 1); assert.equal(h.calls.redos, 1);
  h.adapter.save(); h.adapter.open(); h.adapter.exportVideo(); h.adapter.exportBlender(); h.adapter.aiSettings();
  assert.ok(['btn-save-json', 'btn-load-json', 'btn-open-render', 'exportBlender', 'aiSettings'].every(a => h.calls.actions.includes(a)));
  h.adapter.cancel(); assert.ok(h.calls.actions.includes('abort')); assert.ok(h.calls.actions.includes('cancelPixelMatch'));
});

test('explicit camera prompts use the scene-preserving workspace start action without invoking the legacy director', async () => {
  for (const prompt of ['put me in the set', 'Please open my webcam', 'Can you enable the virtual cam?']) {
    const h = harness(), before = plain(h.project.objects);
    assert.equal(await h.adapter.direct(prompt), true, prompt);
    assert.equal(h.calls.direct.length, 0); assert.equal(h.calls.camera.length, 1);
    assert.equal(h.calls.camera[0].opts.audio, false); assert.equal(h.calls.camera[0].opts.noDemoFallback, true);
    assert.deepEqual(plain(h.project.objects.filter(object => object.type !== 'video_subject')), before);
  }
});

test('failed explicit camera prompts report rejection so the workspace retains their draft', async () => {
  const h = harness({ cameraFailure: true }), before = plain(h.project);
  assert.equal(await h.adapter.direct('open my webcam'), false);
  assert.deepEqual(plain(h.project), before); assert.equal(h.calls.direct.length + h.calls.demos, 0);
});

test('ordinary and explanatory prompts remain on the director route and preserve its rejected result', async () => {
  const h = harness(); h.context.setDirector.executePrompt = async () => false;
  assert.equal(await h.adapter.direct('explain my camera framing'), false);
  assert.equal(h.calls.camera.length, 0);
});
