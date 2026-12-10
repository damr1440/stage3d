import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('    const twoFrameSetStudio = {');
const end = html.indexOf('    const setDirector = {', start);
assert.ok(start > 0 && end > start);
const FILE = { name: 'room.mp4', type: 'video/mp4', size: 1024 };

// Real source methods, with only video decoding, DOM pixels, URL leases and clocks mocked.
function harness(config = {}) {
  const opened = [], revoked = [], videos = [], deadlines = [], canvases = [], toasts = [];
  function makeCanvas() {
    const c = { width: 0, height: 0, value: 0, getContext: () => ({
      drawImage(source) { c.value = source instanceof FakeVideo ? source.currentTime * 20 : source.value || 0; },
      getImageData(_x, _y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) {
          data[i] = data[i + 1] = data[i + 2] = c.value; data[i + 3] = 255;
        }
        return { data };
      }
    }) };
    canvases.push(c);
    return c;
  }
  class FakeVideo extends EventTarget {
    constructor(options) {
      super(); this.options = options; this.videoWidth = options.width ?? 1920;
      this.videoHeight = options.height ?? 1080; this.duration = options.duration ?? 10;
      this.readyState = 0; this._time = 0; this.src = ''; this.stopped = false;
      this.listeners = new Map();
    }
    addEventListener(type, listener, options) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
      return super.addEventListener(type, listener, options);
    }
    removeEventListener(type, listener, options) {
      this.listeners.get(type)?.delete(listener);
      return super.removeEventListener(type, listener, options);
    }
    load() {
      if (!this.src) { this.readyState = 0; return; }
      if (this.options.loadThrows) throw new Error('load failed');
      if (!this.options.metadataStall) queueMicrotask(() => {
        if (!this.src) return;
        this.readyState = 1;
        this.dispatchEvent(new Event(this.options.decodeError ? 'error' : 'loadedmetadata'));
      });
    }
    set currentTime(value) {
      if (this.options.seekThrows) throw new Error('seek failed');
      this._time = value;
      if (!this.options.seekStall) queueMicrotask(() => {
        if (!this.src) return;
        this.readyState = this.options.frameStall ? 1 : 2;
        this.dispatchEvent(new Event('seeked'));
      });
    }
    get currentTime() { return this._time; }
    pause() { this.stopped = true; }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
  }
  const context = vm.createContext({
    AbortController, Uint8ClampedArray, clearTimeout,
    setTimeout(fn, ms) { deadlines.push(ms); return setTimeout(fn, Math.min(ms, 15)); },
    URL: { createObjectURL(file) { opened.push(file); return `blob:fixture-${opened.length}`; }, revokeObjectURL(url) { revoked.push(url); } },
    document: {
      getElementById: () => null,
      createElement(tag) {
        if (tag === 'canvas') return makeCanvas();
        assert.equal(tag, 'video');
        const options = typeof config === 'function' ? config(videos.length) : config;
        const video = new FakeVideo(options); videos.push(video); return video;
      }
    },
    geminiStudio: { iterController: null }, activeInspectorTab: 'none',
    showToast: text => toasts.push(String(text)),
    clamp: (v, min, max) => Math.min(max, Math.max(min, v))
  });
  vm.runInContext(`${html.slice(start, end)} globalThis.two = twoFrameSetStudio;`, context);
  return { two: context.two, context, opened, revoked, videos, deadlines, canvases, toasts };
}

test('source cloning preserves portrait, landscape, tiny-image ratios and caps the longest axis', () => {
  const h = harness();
  for (const [w, hgt, ow, oh] of [[1080, 1920, 900, 1600], [3840, 2160, 1600, 900],
    [120, 300, 120, 300], [100, 20, 100, 20], [300, 120, 300, 120]]) {
    const c = h.two.cloneSourceCanvas({ width: w, height: hgt });
    assert.equal(c.width, ow); assert.equal(c.height, oh);
    assert.ok(Math.abs(c.width / c.height - w / hgt) < 0.001);
  }
});

test('cloning rejects undecoded, nonfinite and excessively large image dimensions', () => {
  const h = harness();
  for (const source of [null, {}, { width: 0, height: 50 }, { width: Infinity, height: 50 },
    { videoWidth: 0, videoHeight: 0, width: 300, height: 150 },
    { width: 8193, height: 100 }, { width: 8000, height: 8000 }]) {
    assert.throws(() => h.two.cloneSourceCanvas(source));
  }
});

test('video extraction seeks two local timestamps, preserves portrait ratio and releases every resource', async () => {
  const h = harness({ width: 1080, height: 1920 });
  const pair = await h.two.decodeVideoFramePair(FILE);
  assert.equal(pair.frameA.width, 900); assert.equal(pair.frameA.height, 1600);
  assert.equal(pair.frameB.width, 900); assert.equal(pair.frameB.height, 1600);
  assert.deepEqual(Array.from(pair.metadata.timestamps), [1.5, 7.5]);
  assert.equal(pair.metadata.source, 'video');
  assert.equal(h.revoked.length, 1);
  assert.equal(h.videos[0].stopped, true);
  assert.equal(h.videos[0].src, '');
  assert.equal(h.two.frameLoadController, null);
  assert.ok([...h.videos[0].listeners.values()].every(set => set.size === 0));
  assert.deepEqual(h.deadlines, [10000, 6000, 6000]);
  // Decoding alone does not replace the current scene or references.
  assert.equal(h.two.frameA, null);
});

for (const [label, file] of [
  ['empty', { ...FILE, size: 0 }],
  ['oversized', { ...FILE, size: 128 * 1024 * 1024 + 1 }],
  ['invalid size', { ...FILE, size: NaN }],
  ['non-video', { ...FILE, type: 'image/png', name: 'photo.png' }]
]) test(`${label} video input is rejected before URL or decoder allocation`, async () => {
  const h = harness();
  await assert.rejects(h.two.decodeVideoFramePair(file));
  assert.equal(h.opened.length, 0); assert.equal(h.videos.length, 0);
});

for (const [label, config, expected] of [
  ['metadata never arrives', { metadataStall: true }, /metadata timed out/],
  ['seek never finishes', { seekStall: true }, /frame decoding timed out/],
  ['decoded frame never arrives', { frameStall: true }, /frame decoding timed out/],
  ['decoder errors', { decodeError: true }, /could not be decoded/],
  ['load throws synchronously', { loadThrows: true }, /load failed/],
  ['seek throws synchronously', { seekThrows: true }, /seek failed/],
  ['duration is infinite', { duration: Infinity }, /600 seconds/],
  ['duration exceeds ten minutes', { duration: 601 }, /600 seconds/],
  ['decoded image is too large', { width: 8000, height: 8000 }, /16 megapixels/]
]) test(`${label} terminates and revokes its local media URL`, async () => {
  const h = harness(config);
  await assert.rejects(h.two.decodeVideoFramePair(FILE), expected);
  assert.equal(h.revoked.length, 1);
  assert.equal(h.videos[0].stopped, true);
  assert.equal(h.videos[0].src, '');
  assert.equal(h.two.frameLoadController, null);
  assert.ok([...h.videos[0].listeners.values()].every(set => set.size === 0));
});

test('cancelling a decode aborts event waits and retains previous reference frames', async () => {
  const h = harness({ metadataStall: true });
  const original = { width: 100, height: 100 };
  h.two.frameA = original;
  const controller = new AbortController();
  const task = h.two.decodeVideoFramePair(FILE, { signal: controller.signal });
  controller.abort();
  await assert.rejects(task, error => error.name === 'AbortError');
  assert.equal(h.two.frameA, original);
  assert.equal(h.revoked.length, 1);
});

test('a newer file aborts the earlier decoder and only its result can become current', async () => {
  const h = harness(index => index === 0 ? { metadataStall: true } : {});
  const older = h.two.decodeVideoFramePair(FILE);
  const rejected = assert.rejects(older, error => error.name === 'AbortError');
  const latest = await h.two.decodeVideoFramePair({ ...FILE, name: 'new-room.mp4' });
  await rejected;
  h.two.setReferenceFrames(latest.frameA, latest.frameB, latest.metadata);
  assert.equal(h.two.frameA, latest.frameA);
  assert.equal(h.revoked.length, 2);
  assert.equal(h.two.frameProvenance.label, 'new-room.mp4');
});

test('a completed old decode cannot overwrite a newer reference selection', async () => {
  const h = harness();
  const old = await h.two.decodeVideoFramePair(FILE);
  const photo = { width: 100, height: 100 };
  h.two.setReferenceFrames(photo, photo, { source: 'photo' });
  assert.throws(() => h.two.setReferenceFrames(old.frameA, old.frameB, old.metadata), error => error.name === 'AbortError');
  assert.equal(h.two.frameA, photo);
});

test('synthetic, duplicated, similar and uncalibrated frame pairs have truthful provenance', () => {
  const h = harness();
  const a = { width: 100, height: 100, value: 10 }, b = { width: 100, height: 100, value: 90 };
  h.two.setReferenceFrames(a, b, { source: 'demo', syntheticSecond: true });
  assert.match(h.two.getFramePairDescription(), /synthetic/);
  h.two.setReferenceFrames(a, a, { source: 'photo' });
  assert.equal(h.two.frameProvenance.duplicatedSecond, true);
  assert.match(h.two.getFramePairDescription(), /no second-angle information/);
  h.two.setReferenceFrames(a, { ...a }, { source: 'camera' });
  assert.equal(h.two.frameProvenance.visuallySimilar, true);
  assert.match(h.two.getFramePairDescription(), /visually similar/);
  h.two.setReferenceFrames(a, b, { source: 'video' });
  assert.equal(h.two.frameProvenance.visuallySimilar, false);
  assert.match(h.two.getFramePairDescription(), /uncalibrated/);
  h.two.setReferenceFrames(a, b, { source: 'camera', frameSources: ['demo', 'camera'] });
  assert.match(h.two.getFramePairDescription(), /includes a synthetic demo/);
});

test('replacing references aborts current comparison controllers and clears the old measurement', () => {
  const h = harness();
  const local = new AbortController(), remote = new AbortController();
  h.two.matchController = local;
  h.context.geminiStudio.iterController = remote;
  h.two.lastMatchPct = 92;
  h.two.lastMatchResult = { pct: 92 };
  const photo = { width: 100, height: 100 };
  h.two.setReferenceFrames(photo, photo, { source: 'photo' });
  assert.equal(local.signal.aborted, true); assert.equal(remote.signal.aborted, true);
  assert.equal(h.two.lastMatchPct, null); assert.equal(h.two.lastMatchResult, null);
  assert.equal(h.two.frameRevision, 1);
});

test('internal demo initialization can preserve the explicitly requested build iteration', () => {
  const h = harness();
  const controller = new AbortController();
  h.context.geminiStudio.iterController = controller;
  const photo = { width: 100, height: 100 };
  h.two.setReferenceFrames(photo, photo, { source: 'demo', syntheticSecond: true }, { preserveIteration: true });
  assert.equal(controller.signal.aborted, false);
});
