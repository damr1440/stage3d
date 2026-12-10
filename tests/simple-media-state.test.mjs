import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

// Exercise the production methods, including the production undo/redo path.
// Canvas drawing, GPU uploads and media playback are mocked; no camera, network,
// provider account or real-time renderer is required by this suite.
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function between(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `Production source must contain ${startMarker.trim()}`);
  return html.slice(start, end);
}
const backgroundSource = between('      rememberBackgroundFor(', '\n      captureCleanPlate(');
const playbackSource = between('      syncFootagePlayback(', '\n      getSourceElement(');
const artworkSource = between('      swapWallArtwork(', '\n      // Safely sanitize & rasterize');
const historySource = between('    function snapshotProject(', '\n    function updateUndoButtons(');
const subject = (id, sourceMode, mediaId) => ({
  id, type: 'video_subject', name: id, params: { sourceMode, ...(mediaId ? { mediaId } : {}) }
});

function historyContext(project, extra = {}) {
  const context = vm.createContext({
    project, undoStack: [], redoStack: [], selectedObjId: project.objects[0]?.id || null,
    selectedKeyframe: null, camManualOverride: false,
    syncAllUI() {}, updateUndoButtons() {}, ...extra
  });
  vm.runInContext(historySource, context);
  return context;
}

function backgroundHarness() {
  const context = vm.createContext({ project: { objects: [] } });
  vm.runInContext(`globalThis.media = ({${backgroundSource}\n});`, context);
  Object.assign(context.media, { hasBgRef: true, bgRefOwner: null, webcamActive: true, webcamRequestSequence: 7 });
  return { context, media: context.media };
}

test('clean plates belong to the captured uploaded source and cannot leak to another source', () => {
  const { media } = backgroundHarness();
  const original = subject('Presenter A', 'footage', 'upload-a');
  assert.equal(media.hasBackgroundFor(original), false, 'An unowned global texture is not a usable plate.');
  media.rememberBackgroundFor(original);
  assert.equal(media.hasBackgroundFor(original), true);
  assert.equal(media.hasBackgroundFor(subject('Same source, second layer', 'footage', 'upload-a')), true);
  assert.equal(media.hasBackgroundFor(subject('Presenter B', 'footage', 'upload-b')), false);
  assert.equal(media.hasBackgroundFor(subject('No media', 'footage')), false);
  assert.equal(media.hasBackgroundFor(subject('Live camera', 'webcam')), false);
  assert.equal(media.hasBackgroundFor(subject('Demo', 'demo')), false);
  media.hasBgRef = false;
  assert.equal(media.hasBackgroundFor(original), false, 'Source identity alone does not imply that a plate exists.');
});

test('camera clean plates expire when the camera stops or a new camera session starts', () => {
  const { media } = backgroundHarness();
  const webcam = subject('Live camera', 'webcam');
  media.rememberBackgroundFor(webcam);
  assert.equal(media.hasBackgroundFor(webcam), true);
  media.webcamActive = false;
  assert.equal(media.hasBackgroundFor(webcam), false);
  media.webcamActive = true;
  media.webcamRequestSequence++;
  assert.equal(media.hasBackgroundFor(webcam), false, 'A restarted camera must not reuse the old framing.');
  media.rememberBackgroundFor(webcam);
  assert.equal(media.hasBackgroundFor(webcam), true);
  assert.equal(media.hasBackgroundFor(subject('Uploaded footage', 'footage', 'upload-a')), false);
});

test('project replacement invalidates a clean plate even when the new project reuses the same media ID', () => {
  const { context, media } = backgroundHarness();
  const footage = subject('Presenter', 'footage', 'upload-a');
  context.project.objects.push(footage);
  media.rememberBackgroundFor(footage);
  assert.equal(media.hasBackgroundFor(footage), true);
  context.project = plain(context.project);
  assert.equal(media.hasBackgroundFor(context.project.objects[0]), false);
  media.rememberBackgroundFor(context.project.objects[0]);
  assert.equal(media.hasBackgroundFor(context.project.objects[0]), true);
});

function video(options = {}) {
  return {
    readyState: 2, paused: true, currentTime: 0, duration: 8, playbackRate: 1,
    plays: 0, pauses: 0,
    play() { this.plays++; this.paused = false; return Promise.resolve(); },
    pause() { this.pauses++; this.paused = true; },
    ...options
  };
}

function playbackHarness(objects, entries) {
  const context = historyContext({ objects }, { playbackSpeed: 1.5 });
  vm.runInContext(`globalThis.media = ({${playbackSource}\n});`, context);
  context.media.uploadedMap = new Map(entries);
  return { context, media: context.media };
}

test('replaced footage pauses while retained media resumes when real undo restores its reference', () => {
  const original = video({ paused: false }), replacement = video();
  const { context, media } = playbackHarness([subject('Presenter', 'footage', 'original')], [
    ['original', { kind: 'video', el: original }],
    ['replacement', { kind: 'video', el: replacement }]
  ]);
  context.snapshotProject();
  context.project.objects[0].params.mediaId = 'replacement';
  media.syncFootagePlayback(1, true);
  assert.equal(original.paused, true);
  assert.equal(original.pauses, 1);
  assert.equal(replacement.plays, 1);
  assert.equal(replacement.playbackRate, 1.5);
  assert.equal(media.uploadedMap.size, 2, 'Undo needs both retained media assets.');

  context.undo();
  assert.equal(context.project.objects[0].params.mediaId, 'original');
  media.syncFootagePlayback(1, true);
  assert.equal(original.plays, 1);
  assert.equal(original.paused, false);
  assert.equal(replacement.paused, true);
  assert.equal(replacement.pauses, 1);
  assert.equal(media.uploadedMap.size, 2);

  context.redo();
  media.syncFootagePlayback(1, true);
  assert.equal(original.paused, true);
  assert.equal(replacement.plays, 2);
});

test('unreferenced buffering clips are paused before decoder readiness is considered', () => {
  const removed = video({ readyState: 1, paused: false, currentTime: 3 });
  const current = video();
  const { media } = playbackHarness([subject('Presenter', 'footage', 'current')], [
    ['removed', { kind: 'video', el: removed }], ['current', { kind: 'video', el: current }]
  ]);
  media.syncFootagePlayback(6, true);
  assert.equal(removed.paused, true);
  assert.equal(removed.pauses, 1);
  assert.equal(removed.currentTime, 3, 'Retained but unused footage is not scrubbed.');
  assert.equal(current.plays, 1);
});

test('paused preview scrubs only referenced decoded clips and leaves images and loading clips alone', () => {
  const current = video({ paused: false, currentTime: 0, duration: 8 });
  const removed = video({ paused: false, currentTime: 4 });
  const loading = video({ readyState: 1 });
  const image = { kind: 'image', el: { readyState: 2, play() { assert.fail('An image cannot play.'); }, pause() { assert.fail('An image cannot pause.'); } } };
  const { media } = playbackHarness([
    subject('Presenter', 'footage', 'current'), subject('Loading', 'footage', 'loading'), subject('Still', 'footage', 'image')
  ], [['current', { kind: 'video', el: current }], ['removed', { kind: 'video', el: removed }],
    ['loading', { kind: 'video', el: loading }], ['image', image]]);
  media.syncFootagePlayback(10, false);
  assert.equal(current.paused, true);
  assert.equal(current.currentTime, 2);
  assert.equal(removed.paused, true);
  assert.equal(removed.currentTime, 4);
  assert.equal(loading.plays + loading.pauses, 0);
  assert.equal(loading.currentTime, 0);
});

class MockCanvas {
  constructor(label = 'canvas') { this.label = label; this.width = 512; this.height = 512; this.draws = []; }
  getContext() { return { fillRect() {}, drawImage: (...args) => this.draws.push(args) }; }
}

function artworkHarness({ existing = true } = {}) {
  const originalCanvas = new MockCanvas('original pixels');
  const originalTexture = { id: 'original GPU texture' };
  const originalAsset = { canvas: originalCanvas, tex: originalTexture, thumbUrl: 'original thumbnail',
    meshCacheKey: 'original geometry', mesh: { id: 'original mesh' }, customMetadata: 'keep metadata' };
  const target = { id: 'art-object', type: 'captured_prop', name: 'Original wall art',
    params: { propKey: 'original-asset', onWall: true, modelShape: 'relief', depth: 0.3 } };
  const capture = { id: 'room-capture' };
  const calls = { uploads: [], notifications: [], syncs: 0, previews: 0 };
  let serial = 0;
  const project = { objects: existing ? [target] : [], envStage: { wallArtStyle: 'mono', width: 11, height: 6, depth: 10 }, lighting: { floorY: -1.05 } };
  let context;
  context = historyContext(project, {
    engine: { ok: true }, gl: {}, activeInspectorTab: 'studio',
    document: { createElement(tag) { assert.equal(tag, 'canvas'); return new MockCanvas('replacement pixels'); } },
    ensureEnvStageState: () => context.project.envStage,
    envStageStudio: {
      getActiveCapture: () => capture,
      loadDemoCapture() { assert.fail('The user already has a room.'); },
      uploadCanvasPixelPerfect(...args) { calls.uploads.push(args); return { id: 'texture-' + calls.uploads.length }; },
      makeThumbDataUrl(canvas) { return 'thumbnail:' + canvas.label; }
    },
    roomObjectScanner: { propAssets: new Map(existing ? [['original-asset', originalAsset]] : []) },
    makeId: prefix => prefix + '-' + (++serial),
    createDefaultObject(type, config) { return { id: 'new-object-' + (++serial), type, ...config }; },
    syncAllUI() { calls.syncs++; }, renderEnvObjectsList() { calls.previews++; },
    showToast(message) { calls.notifications.push(message); }
  });
  vm.runInContext(`globalThis.director = ({${artworkSource}\n});`, context);
  Object.assign(context.director, {
    artStyles: [{ id: 'ocean', label: 'Ocean' }, { id: 'mono', label: 'Monochrome' }], artCycleIdx: 0,
    createArtworkCanvas: style => new MockCanvas(style)
  });
  return { context, director: context.director, assets: context.roomObjectScanner.propAssets,
    originalAsset, originalCanvas, originalTexture, target, calls };
}

test('preset artwork replacement preserves the previous pixels and GPU texture through actual undo and redo', () => {
  const h = artworkHarness();
  const result = h.director.swapWallArtwork('ocean');
  assert.equal(result, h.target);
  assert.equal(h.context.undoStack.length, 1, 'One art replacement is one undoable edit.');
  assert.equal(h.context.undoStack[0].envStage.wallArtStyle, 'mono', 'The snapshot precedes the preset metadata change.');
  const replacementKey = result.params.propKey;
  assert.notEqual(replacementKey, 'original-asset');
  assert.equal(h.assets.size, 2);
  assert.equal(h.assets.get('original-asset'), h.originalAsset);
  assert.equal(h.originalAsset.canvas, h.originalCanvas);
  assert.equal(h.originalAsset.tex, h.originalTexture);
  assert.equal(h.originalAsset.thumbUrl, 'original thumbnail');
  assert.equal(h.originalAsset.meshCacheKey, 'original geometry');
  const replacementAsset = h.assets.get(replacementKey);
  assert.notEqual(replacementAsset.canvas, h.originalCanvas);
  assert.notEqual(replacementAsset.tex, h.originalTexture);
  assert.equal(replacementAsset.customMetadata, 'keep metadata');
  assert.equal(replacementAsset.mesh, null);
  assert.equal(h.calls.uploads.length, 1);
  assert.equal(h.calls.uploads[0][2], undefined, 'A fresh texture must be allocated instead of overwriting the undo texture.');
  assert.equal(h.context.project.envStage.wallArtStyle, 'ocean');

  h.context.undo();
  assert.equal(h.context.project.objects[0].params.propKey, 'original-asset');
  assert.equal(h.context.project.objects[0].name, 'Original wall art');
  assert.equal(h.context.project.envStage.wallArtStyle, 'mono');
  assert.equal(h.assets.get(h.context.project.objects[0].params.propKey).canvas, h.originalCanvas);
  h.context.redo();
  assert.equal(h.context.project.objects[0].params.propKey, replacementKey);
  assert.equal(h.context.project.envStage.wallArtStyle, 'ocean');
  assert.equal(h.assets.get(replacementKey), replacementAsset);
});

for (const kind of ['canvas', 'image']) {
  test(`custom ${kind} artwork has one snapshot and does not falsely select a preset`, () => {
    const h = artworkHarness();
    const uploaded = kind === 'canvas' ? new MockCanvas('uploaded canvas') : { naturalWidth: 640, naturalHeight: 480, kind: 'decoded image' };
    h.director.swapWallArtwork(uploaded, 'My uploaded artwork');
    assert.equal(h.context.undoStack.length, 1);
    assert.equal(h.context.project.envStage.wallArtStyle, 'mono');
    const newAsset = h.assets.get(h.target.params.propKey);
    assert.equal(newAsset.canvas.draws[0][0], uploaded);
    assert.equal(h.target.name, 'Wall Art · My uploaded artwork');
    assert.equal(h.originalAsset.canvas, h.originalCanvas);
    h.context.undo();
    assert.equal(h.context.project.objects[0].params.propKey, 'original-asset');
  });
}

test('mounting first wall art creates one undoable object without destroying its redo asset', () => {
  const h = artworkHarness({ existing: false });
  const created = h.director.swapWallArtwork('ocean');
  assert.equal(h.context.undoStack.length, 1);
  assert.equal(h.context.project.objects.length, 1);
  assert.equal(created.params.captureId, 'room-capture');
  const asset = h.assets.get(created.params.propKey);
  assert.ok(asset);
  h.context.undo();
  assert.equal(h.context.project.objects.length, 0);
  assert.equal(h.context.project.envStage.wallArtStyle, 'mono');
  h.context.redo();
  assert.equal(h.context.project.objects.length, 1);
  assert.equal(h.assets.get(h.context.project.objects[0].params.propKey), asset);
});
