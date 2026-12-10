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
const plain = value => JSON.parse(JSON.stringify(value));
const sceneObject = (id, type = 'box') => ({ id, type, name: id, visible: true,
  pos: [1, 0, -1], rot: [0, 0, 0], scale: [1, 1, 1], params: {},
  material: { color: '#224466' }, keyframes: [], motion: {} });

function harness(options = {}) {
  const { document, window } = parseHTML('<html><body><div id="toast"></div><div id="inspector-body"></div><div id="pane-viewport"></div><div id="viewport-stage-wrap"></div></body></html>');
  const calls = { snapshots: 0, syncs: 0, renders: 0, thumbs: 0, builds: [], direct: [], imports: [],
    camera: [], captures: [], frames: [], stops: 0, temporaryStops: 0, temporaryPauses: 0,
    subjects: 0, demos: 0, notifications: [], actions: [], videoConstraints: [], undos: 0, redos: 0 };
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
    getActiveVideoSubject: () => context.project.objects.find(o => o.type === 'video_subject') || null,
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
    walkMode: { active: false },
    virtualCamStudio: { active: false, cleanFeed: false, syncButtons() {}, toggleCleanFeedMode(value) { this.cleanFeed = value; calls.actions.push('cleanFeed'); } },
    roomSetWizard: { async handleFiles(files) { calls.imports.push(files); }, selectedStyle: 'loft' },
    mediaStudio: { webcamActive: !!options.webcam, webcamVideo: video, webcamStream: options.webcam ? mountedStream : null, webcamRequestSequence: 0,
      liveRecActive: false, liveRecStart: 0, liveRecElapsed: 0,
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
      frameRevision: 1, frameLoadSequence: 0, frameProvenance: { source: 'photo', frameSources: ['photo', 'photo'] }, lastMatchPct: null, isMatching: false,
      getFramePairDescription: () => 'Two reference frames; camera baseline and room scale are uncalibrated.',
      cloneSourceCanvas(source) { calls.captures.push(source); return { id: 'captured-' + calls.captures.length, width: 1280, height: 720 }; },
      setReferenceFrames(a, b, metadata) { this.frameA = a; this.frameB = b; this.frameProvenance = metadata; this.frameRevision++; calls.frames.push({ a, b, metadata }); },
      cancelPixelMatch() { calls.actions.push('cancelPixelMatch'); }, cancelReferenceWork() { this.frameLoadSequence++; calls.actions.push('cancelReferenceWork'); },
      toggleRefCompare() { calls.actions.push('compare'); },
      generateDemoTwoFramePair(style) { calls.actions.push(['example', style]); }
    },
    geminiStudio: { iterRunning: false, iterHistory: [], lastIterResult: null, isConnected: () => false,
      iterController: { abort() { calls.actions.push('abort'); } },
      async runIterativeGeminiReconstruction(...args) { calls.builds.push(args); return { measured: false }; },
      async matchLightingFromWebcamWithGemini() { calls.actions.push('matchLight'); }
    },
    setDirector: { async executePrompt(...args) { calls.direct.push(args); },
      addSetDecorProp(kind) { calls.actions.push(['addProp', kind]); },
      applySpaciousness(value) { context.project.envStage.spaciousness = value; },
      applyLightingMood(value) { calls.actions.push(['mood', value]); } },
    cameraCalibrationStudio: { apply(values) { Object.assign(context.project.camera, values); calls.actions.push(['camera', values]); },
      saveReferenceCamera() { calls.actions.push('saveCamera'); }, restoreReferenceCamera() { calls.actions.push('recallCamera'); },
      async matchReferenceBlur() { calls.actions.push('matchBlur'); } }
  });
  vm.runInContext(helpers, context);
  vm.runInContext(source + '\nglobalThis.adapter = createSimpleWorkspaceAdapter();', context);
  return { context, adapter: context.adapter, calls, document, video, mountedStream, temporaryStream,
    setCapture(value) { capture = value; context.envStageStudio.captures = value ? [value] : []; }, get project() { return context.project; } };
}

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
