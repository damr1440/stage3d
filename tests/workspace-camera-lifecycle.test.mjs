import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('      async startWebcam(targetObj');
const end = html.indexOf('\n      startDemo(', start);
assert.ok(start > 0 && end > start, 'Real mediaStudio camera lifecycle methods must be present.');
const lifecycle = html.slice(start, end);
const plain = value => JSON.parse(JSON.stringify(value));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fakeStream(id) {
  const track = { id, stops: 0, stop() { this.stops++; } };
  return { id, track, getTracks: () => [track], getVideoTracks: () => [track] };
}
const presenter = name => ({ name, visible: false, material: { opacity: 0.5 }, params: {}, pos: [0, 0, 0] });

function harness(options = {}) {
  const { document } = parseHTML('<html><body></body></html>');
  const calls = { constraints: [], demos: 0, subjects: 0, notifications: [], badges: [], syncs: 0, play: 0, frames: 0, devices: 0 };
  const realCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const node = realCreate(tag);
    if (tag === 'video') Object.assign(node, { videoWidth: 1280, videoHeight: 720, readyState: 2,
      play() { calls.play++; return options.play ? options.play(calls.play) : Promise.resolve(); }, pause() {} });
    return node;
  };
  const context = vm.createContext({ document,
    navigator: { mediaDevices: { getUserMedia(constraints) {
      calls.constraints.push(plain(constraints));
      return options.getUserMedia ? options.getUserMedia(calls.constraints.length) : Promise.resolve(fakeStream('default'));
    } } },
    project: { lighting: { floorY: -1.05 } },
    showToast(message) { calls.notifications.push(message); },
    syncLiveCamDock() {}, syncAllUI() { calls.syncs++; },
    ensureVideoSubjectOnStage() { calls.subjects++; return presenter('Implicit subject'); },
    setTimeout() { throw new Error('Calibration must remain disabled in these explicit workspace calls.'); }
  });
  vm.runInContext('globalThis.camera = ({' + lifecycle + '\n});', context);
  const camera = context.camera;
  Object.assign(camera, { webcamStream: null, webcamVideo: null, webcamActive: false, demoActive: false,
    startDemo() { calls.demos++; }, updateBadge(message) { calls.badges.push(message); },
    waitForVideoFrame() { calls.frames++; return options.frames ? options.frames(calls.frames) : Promise.resolve(true); },
    refreshDevices() { calls.devices++; return options.devices ? options.devices(calls.devices) : Promise.resolve(); }
  });
  return { context, camera, calls, document };
}

const startupOptions = isCurrent => ({ audio: false, silent: true, noDemoFallback: true, skipAutoCalibrate: true, isCurrent });

test('real webcam startup discards a cancelled permission result without replacing or stopping a newer active stream', async () => {
  const oldPermission = deferred(), oldStream = fakeStream('old'), newStream = fakeStream('new');
  const h = harness({ getUserMedia: call => call === 1 ? oldPermission.promise : Promise.resolve(newStream) });
  const oldPresenter = presenter('Old'), before = plain(oldPresenter), newPresenter = presenter('New');
  let generation = 1;
  const oldRequest = h.camera.startWebcam(oldPresenter, null, startupOptions(() => generation === 1));
  generation = 2; h.camera.stopWebcam(true);
  assert.equal(await h.camera.startWebcam(newPresenter, null, startupOptions(() => generation === 2)), true);
  oldPermission.resolve(oldStream);
  assert.equal(await oldRequest, false);
  assert.equal(h.camera.webcamStream, newStream); assert.equal(h.camera.webcamVideo.srcObject, newStream);
  assert.equal(h.camera.webcamActive, true); assert.equal(newStream.track.stops, 0); assert.ok(oldStream.track.stops >= 1);
  assert.deepEqual(plain(oldPresenter), before); assert.equal(newPresenter.params.sourceMode, 'webcam');
  assert.equal(h.calls.demos + h.calls.subjects, 0);
});

for (const stage of ['play', 'frames', 'devices']) {
  test(`real webcam startup cancelled during ${stage} cannot overwrite the newer camera or presenter`, async () => {
    const reached = deferred(), blocked = deferred(), oldStream = fakeStream('old'), newStream = fakeStream('new');
    const h = harness({ getUserMedia: call => Promise.resolve(call === 1 ? oldStream : newStream),
      [stage]: call => {
        if (call === 1) { reached.resolve(); return blocked.promise; }
        return Promise.resolve(stage === 'frames' ? true : undefined);
      }
    });
    const oldPresenter = presenter('Old'), before = plain(oldPresenter), newPresenter = presenter('New');
    let generation = 1;
    const oldRequest = h.camera.startWebcam(oldPresenter, null, startupOptions(() => generation === 1));
    await reached.promise;
    generation = 2; h.camera.stopWebcam(true);
    assert.equal(await h.camera.startWebcam(newPresenter, null, startupOptions(() => generation === 2)), true);
    blocked.resolve(stage === 'frames' ? true : undefined);
    assert.equal(await oldRequest, false);
    assert.equal(h.camera.webcamStream, newStream); assert.equal(h.camera.webcamVideo.srcObject, newStream);
    assert.equal(h.camera.webcamActive, true); assert.equal(newStream.track.stops, 0); assert.ok(oldStream.track.stops >= 1);
    assert.deepEqual(plain(oldPresenter), before); assert.equal(h.calls.demos + h.calls.subjects, 0);
  });
}

test('a cancelled permission failure cannot start a video-only retry, show a stale error or substitute a demo', async () => {
  const permission = deferred(); const h = harness({ getUserMedia: () => permission.promise });
  let current = true;
  const request = h.camera.startWebcam(presenter('Cancelled'), null, startupOptions(() => current));
  current = false; h.camera.stopWebcam(true);
  permission.reject(Object.assign(new Error('Device resolution unavailable'), { name: 'OverconstrainedError' }));
  assert.equal(await request, false); assert.equal(h.calls.constraints.length, 1);
  assert.deepEqual(h.calls.notifications, []); assert.equal(h.calls.demos + h.calls.subjects, 0);
  assert.equal(h.camera.webcamActive, false);
});

test('real webcam permission denial preserves explicit no-demo behavior and never requests audio without opt-in', async () => {
  const h = harness({ getUserMedia: () => Promise.reject(Object.assign(new Error('Not allowed'), { name: 'NotAllowedError' })) });
  const subject = presenter('Existing'), before = plain(subject);
  assert.equal(await h.camera.startWebcam(subject, null, startupOptions(() => true)), false);
  assert.deepEqual(plain(subject), before); assert.equal(h.calls.demos + h.calls.subjects, 0);
  assert.equal(h.calls.constraints.length, 1); assert.equal(h.calls.constraints[0].audio, false);
  assert.equal(h.camera.webcamActive, false);
});
