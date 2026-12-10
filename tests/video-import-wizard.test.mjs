import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { getEventListeners } from "node:events";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const twoStart = html.indexOf("    const twoFrameSetStudio = {");
const twoEnd = html.indexOf("    const setDirector = {", twoStart);
const wizardStart = html.indexOf("    const roomSetWizard = {");
const wizardEnd = html.indexOf("\n    function openWizardModal()", wizardStart);
assert.ok(twoStart > 0 && twoEnd > twoStart && wizardStart > 0 && wizardEnd > wizardStart);
const plain = value => JSON.parse(JSON.stringify(value));
const photo = (extra = {}) => ({ name: "room.png", type: "image/png", size: 1024,
  width: 1200, height: 800, color: [40, 80, 120], ...extra });

function harness() {
  const logs = { created: [], revoked: [], video: [], camera: 0, render: 0, toasts: [], demos: 0 };
  const urls = new Map(), timers = new Map(), images = [];
  let timerId = 0, urlId = 0, cameraResult = false;
  function makeCanvas() {
    const canvas = { width: 0, height: 0, color: [0, 0, 0] };
    const ctx = {
      drawImage(source) {
        if (source.drawError) throw new Error("Pixel readback failed");
        canvas.color = source.color || [0, 0, 0];
      },
      getImageData() {
        const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
        for (let i = 0; i < data.length; i += 4) data.set([...canvas.color, 255], i);
        return { data };
      }
    };
    canvas.getContext = () => ctx;
    return canvas;
  }
  class MockImage {
    constructor() { this.onload = null; this.onerror = null; this._src = ""; images.push(this); }
    set src(value) {
      this._src = value;
      if (!value) return;
      const file = urls.get(value);
      this.file = file;
      if (!file.defer) queueMicrotask(() => this.emit(file.error ? "error" : "load"));
    }
    get src() { return this._src; }
    emit(kind = "load") {
      this.naturalWidth = this.file.width; this.naturalHeight = this.file.height;
      this.color = this.file.color; this.drawError = this.file.drawError;
      if (kind === "error") this.onerror?.(new Error("decode failure"));
      else this.onload?.();
    }
  }
  const label = { textContent: "" }, preview = { src: "" };
  const media = { webcamActive: false, webcamVideo: {
    videoWidth: 1280, videoHeight: 720, readyState: 2, color: [20, 40, 60]
  } };
  const context = vm.createContext({
    AbortController, Uint8ClampedArray, console,
    Image: MockImage,
    URL: {
      createObjectURL(file) { const url = "blob:mock-" + (++urlId); urls.set(url, file); logs.created.push(url); return url; },
      revokeObjectURL(url) { urls.delete(url); logs.revoked.push(url); }
    },
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    activeInspectorTab: "studio",
    renderInspector() { logs.render++; },
    showToast(message) { logs.toasts.push(String(message)); },
    mediaStudio: media,
    geminiStudio: { iterController: null },
    document: {
      createElement(tag) { assert.equal(tag, "canvas"); return makeCanvas(); },
      getElementById(id) {
        if (id === "wiz-source-label") return label;
        if (id === "wiz-preview-img") return preview;
        return null;
      },
      querySelectorAll() { return [{ classList: { remove() {} } }]; }
    },
    envStageStudio: {
      makeThumbDataUrl: canvas => "thumb:" + canvas.color.join(","),
      getActiveCapture: () => null,
      isLightSourceReady: video => !!video && video.readyState >= 2 && video.videoWidth > 0,
      async captureFromLiveCamera() { logs.camera++; return typeof cameraResult === "function" ? cameraResult() : cameraResult; },
      generateDemoEnvCanvas() { logs.demos++; throw new Error("An import must never silently create demo content"); }
    }
  });
  vm.runInContext(html.slice(twoStart, twoEnd) + "\n" + html.slice(wizardStart, wizardEnd) +
    "\nglobalThis.two = twoFrameSetStudio; globalThis.wizard = roomSetWizard;", context);
  const two = context.two, wizard = context.wizard;
  two.generateDemoTwoFramePair = () => { logs.demos++; throw new Error("No silent demo fallback"); };
  // The video decoder has its own native-element tests. Here the real wizard
  // is checked against that decoder's cancellation/provenance contract.
  two.decodeVideoFramePair = async (file, options) => {
    logs.video.push({ file, options });
    two.cancelReferenceWork();
    const a = makeCanvas(), b = makeCanvas();
    a.width = b.width = 1600; a.height = b.height = 900;
    a.color = [40, 60, 80]; b.color = [90, 100, 110];
    return { frameA: a, frameB: b, metadata: {
      source: "video", label: file.name, timestamps: [1.5, 7.5], loadToken: two.frameLoadSequence
    } };
  };
  return { context, two, wizard, logs, urls, timers, images, label, preview, media, makeCanvas,
    cameraResult(value) { cameraResult = value; },
    fireTimers() { for (const timer of Array.from(timers.values())) timer.fn(); } };
}

test("one uploaded photo is honestly identified as a duplicated reference, with no second-angle claim", async () => {
  const h = harness();
  await h.wizard.handleFiles([photo()]);
  assert.equal(h.two.frameA, h.two.frameB);
  assert.equal(h.two.frameProvenance.source, "photo");
  assert.equal(h.two.frameProvenance.duplicatedSecond, true);
  assert.equal(h.two.frameProvenance.syntheticSecond, false);
  assert.match(h.label.textContent, /One uploaded room photo.*no second-angle information/);
  assert.equal(h.wizard.customSourceReady, true);
  assert.equal(h.logs.demos + h.logs.camera, 0);
  assert.equal(h.logs.video.length, 0);
  assert.equal(h.urls.size + h.timers.size, 0);
  assert.equal(h.wizard.loadController, null);
});

test("two distinct uploaded photos retain real provenance while visually duplicate photos are identified", async () => {
  const h = harness();
  await h.wizard.handleFiles([photo({ color: [0, 0, 0] }), photo({ color: [255, 255, 255] })]);
  assert.notEqual(h.two.frameA, h.two.frameB);
  assert.equal(h.two.frameProvenance.visuallySimilar, false);
  assert.equal(h.two.frameProvenance.duplicatedSecond, false);
  assert.match(h.label.textContent, /Two uploaded room photos.*uncalibrated/);
  await h.wizard.handleFiles([photo(), photo({ name: "copy.png" })]);
  assert.notEqual(h.two.frameA, h.two.frameB);
  assert.equal(h.two.frameProvenance.visuallySimilar, true);
  assert.match(h.label.textContent, /visually similar.*no reliable second-angle/);
  assert.equal(h.logs.revoked.length, 4);
});

test("the real canvas helper preserves portrait aspect, caps the longest side and never upscales", async () => {
  const h = harness();
  const portrait = await h.wizard.decodePhoto(photo({ width: 1200, height: 2400 }));
  assert.deepEqual([portrait.width, portrait.height], [800, 1600]);
  const small = await h.wizard.decodePhoto(photo({ width: 120, height: 80 }));
  assert.deepEqual([small.width, small.height], [120, 80]);
  const landscape = await h.wizard.decodePhoto(photo({ width: 4000, height: 2000 }));
  assert.deepEqual([landscape.width, landscape.height], [1600, 800]);
  assert.equal(h.urls.size + h.timers.size, 0);
});

test("photo MIME and compressed-size validation reject invalid files before object URL allocation", async () => {
  const h = harness();
  for (const file of [
    photo({ type: "image/svg+xml" }), photo({ type: "text/html" }), photo({ type: "" }),
    photo({ size: 0 }), photo({ size: NaN }), photo({ size: "1024" }), photo({ size: 20 * 1024 * 1024 + 1 })
  ]) await assert.rejects(h.wizard.decodePhoto(file), /PNG, JPEG, WebP or AVIF/);
  assert.equal(h.logs.created.length, 0);
  for (const type of ["image/png", "image/jpeg", "image/webp", "image/avif"]) {
    const canvas = await h.wizard.decodePhoto(photo({ type }));
    assert.equal(canvas.width, 1200);
  }
  assert.equal(h.logs.revoked.length, 4);
});

test("decoded image dimensions reject oversized, zero and non-finite images and always release their URL", async () => {
  const h = harness();
  for (const bounds of [
    { width: 8193, height: 100 }, { width: 4097, height: 4097 },
    { width: 0, height: 100 }, { width: 100, height: 0 },
    { width: Infinity, height: 100 }, { width: 100, height: NaN }
  ]) await assert.rejects(h.wizard.decodePhoto(photo(bounds)), /16 megapixels.*8192/);
  assert.equal(h.logs.created.length, 6);
  assert.equal(h.logs.revoked.length, 6);
  assert.equal(h.urls.size + h.timers.size, 0);
  assert.ok(h.images.every(image => image.src === "" && image.onload === null && image.onerror === null));
});

test("decode error, timeout and explicit cancellation clear handlers, timers, abort listeners and object URLs", async () => {
  const h = harness();
  await assert.rejects(h.wizard.decodePhoto(photo({ error: true })), /could not be decoded/);
  const timeout = h.wizard.decodePhoto(photo({ defer: true }));
  const timed = assert.rejects(timeout, /timed out/);
  h.fireTimers();
  await timed;
  const controller = new AbortController();
  const cancelled = h.wizard.decodePhoto(photo({ defer: true }), controller.signal);
  const aborted = assert.rejects(cancelled, /cancelled/);
  controller.abort();
  await aborted;
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(h.urls.size + h.timers.size, 0);
  assert.equal(h.logs.created.length, h.logs.revoked.length);
  assert.ok(h.images.every(image => image.src === "" && image.onload === null && image.onerror === null));
  const alreadyAborted = new AbortController(); alreadyAborted.abort();
  await assert.rejects(h.wizard.decodePhoto(photo(), alreadyAborted.signal), /cancelled/);
  assert.equal(h.logs.created.length, 3);
});

test("one video is routed through the bounded two-frame decoder and preserves its timestamps", async () => {
  const h = harness();
  const file = { name: "room.mp4", type: "video/mp4", size: 1000 };
  await h.wizard.handleFiles([file]);
  assert.equal(h.logs.video.length, 1);
  assert.equal(h.logs.video[0].file, file);
  assert.ok(h.logs.video[0].options.signal instanceof AbortSignal);
  assert.equal(h.logs.created.length, 0, "the photo decoder was not invoked");
  assert.equal(h.two.frameProvenance.source, "video");
  assert.deepEqual(plain(h.two.frameProvenance.timestamps), [1.5, 7.5]);
  assert.equal(h.wizard.sourceLabel, "room.mp4");
});

test("invalid photo batches leave existing references intact and cancel any partial decode work", async () => {
  const h = harness();
  const existing = h.makeCanvas(); existing.width = 100; existing.height = 100;
  h.two.setReferenceFrames(existing, existing, { source: "photo", label: "Keep me" });
  await h.wizard.handleFiles([photo(), photo({ type: "text/plain" })]);
  assert.equal(h.two.frameA, existing);
  assert.equal(h.two.frameProvenance.label, "Keep me");
  assert.equal(h.urls.size + h.timers.size, 0);
  const allocated = h.logs.created.length;
  await h.wizard.handleFiles([photo(), photo(), photo()]);
  assert.equal(h.logs.created.length, allocated);
  assert.match(h.logs.toasts.at(-1), /one room video or up to two room photos/);
  assert.equal(h.two.frameA, existing);
});

test("a newer wizard import aborts the old one without a stale success or error toast", async () => {
  const h = harness();
  const first = h.wizard.handleFiles([photo({ name: "old.png", defer: true })]);
  const oldImage = h.images[0];
  const second = h.wizard.handleFiles([photo({ name: "new.png", color: [200, 20, 30] })]);
  await Promise.all([first, second]);
  oldImage.emit();
  assert.deepEqual(plain(h.two.frameA.color), [200, 20, 30]);
  assert.equal(h.logs.toasts.length, 1);
  assert.match(h.logs.toasts[0], /references loaded/);
  assert.equal(h.urls.size + h.timers.size, 0);
  assert.equal(h.wizard.loadController, null);
});

test("an explicit reference change during photo decoding discards the stale wizard result", async () => {
  const h = harness();
  const pending = h.wizard.handleFiles([photo({ defer: true })]);
  const replacement = h.makeCanvas(); replacement.width = replacement.height = 100;
  h.two.setReferenceFrames(replacement, replacement, { source: "camera", label: "New capture" });
  h.images[0].emit();
  await pending;
  assert.equal(h.two.frameA, replacement);
  assert.equal(h.two.frameProvenance.source, "camera");
  assert.equal(h.logs.toasts.length, 0);
  assert.equal(h.urls.size + h.timers.size, 0);
});

test("a newer external video import starting during photo decode invalidates that older photo result", async () => {
  const h = harness();
  const existing = h.makeCanvas(); existing.width = existing.height = 100;
  h.two.setReferenceFrames(existing, existing, { source: "capture" });
  const pending = h.wizard.handleFiles([photo({ defer: true })]);
  h.two.cancelReferenceWork(); // Actual decoder's first step; no new frame committed yet.
  h.images[0].emit();
  await pending;
  assert.equal(h.two.frameA, existing);
  assert.equal(h.logs.toasts.length, 0);
});

test("failed camera capture preserves references and never silently switches to a demo", async () => {
  const h = harness();
  const existing = h.makeCanvas(); existing.width = existing.height = 100;
  h.two.setReferenceFrames(existing, existing, { source: "photo" });
  h.cameraResult(false);
  await h.wizard.captureFromCamera();
  assert.equal(h.logs.camera, 1);
  assert.equal(h.logs.demos, 0);
  assert.equal(h.two.frameA, existing);
  assert.equal(h.wizard.customSourceReady, false);
});

test("an active real camera produces one honest duplicated reference without reopening the device", async () => {
  const h = harness();
  h.media.webcamActive = true;
  await h.wizard.captureFromCamera();
  assert.equal(h.logs.camera + h.logs.demos, 0);
  assert.equal(h.two.frameA, h.two.frameB);
  assert.equal(h.two.frameProvenance.source, "camera");
  assert.equal(h.two.frameProvenance.duplicatedSecond, true);
  assert.match(h.label.textContent, /Single camera snapshot.*no second-angle/);
  assert.match(h.logs.toasts[0], /Move the camera.*Snap B/);
});
