import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const a = html.indexOf('      toggleLiveRecord() {'), b = html.indexOf('\n      syncRecordUI()', a);
const method = html.slice(a, b).trim().replace(/,$/, '');

function harness({ renderer = true, codec = true, tainted = false, constructorFails = false, startFails = false } = {}) {
  const events = { messages: [], captures: 0, videoStops: 0, microphoneStops: 0, syncs: 0 };
  const video = { stop() { events.videoStops++; } }, microphone = { stop() { events.microphoneStops++; } };
  const stream = { getVideoTracks: () => [video], addTrack() {} };
  let rec;
  const context = vm.createContext({
    engine: { ok: renderer }, performance,
    pickSupportedCodec: () => codec ? { mime: 'video/webm', ext: 'webm', label: 'WebM' } : null,
    canvas: { captureStream() { events.captures++; if (tainted) throw new Error('SecurityError'); return stream; } },
    window: {}, audioEngine: { dest: null }, showToast: value => events.messages.push(value),
    closeGreenScreenStudio() {}, document: { getElementById: () => null },
    MediaRecorder: class {
      constructor() { if (constructorFails) throw new Error('Unsupported'); this.state = 'inactive'; rec = this; }
      start() { if (startFails) throw new Error('NotAllowed'); this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    }
  });
  const studio = vm.runInContext(`({ liveRecActive:false, liveRecMixCtx:null, webcamStream:null, ${method}, syncRecordUI(){}, updateLiveRecTimer(){} })`, context);
  studio.webcamStream = { getAudioTracks: () => [microphone] };
  studio.syncRecordUI = () => { events.syncs++; };
  return { studio, events, recorder: () => rec };
}

test('recording refuses unsupported renderer or codec without opening a stream', () => {
  for (const opts of [{ renderer: false }, { codec: false }]) {
    const h = harness(opts); h.studio.toggleLiveRecord();
    assert.equal(h.events.captures, 0); assert.equal(h.studio.liveRecActive, false);
    assert.match(h.events.messages[0], /WebGL2/);
  }
});
test('tainted-canvas capture fails gracefully', () => {
  const h = harness({ tainted: true }); assert.doesNotThrow(() => h.studio.toggleLiveRecord());
  assert.equal(h.studio.liveRecActive, false); assert.match(h.events.messages[0], /cannot be recorded/);
});
for (const [label, opts] of [['construction', { constructorFails: true }], ['start', { startFails: true }]]) {
  test(`failed recorder ${label} releases only its canvas video track`, () => {
    const h = harness(opts); assert.doesNotThrow(() => h.studio.toggleLiveRecord());
    assert.equal(h.events.videoStops, 1); assert.equal(h.events.microphoneStops, 0); assert.equal(h.studio.liveRecActive, false);
  });
}
test('stopping a recording releases the capture but preserves the live microphone', () => {
  const h = harness(); h.studio.toggleLiveRecord(); assert.equal(h.studio.liveRecActive, true);
  h.studio.toggleLiveRecord(); assert.equal(h.studio.liveRecActive, false);
  assert.equal(h.events.videoStops, 1); assert.equal(h.events.microphoneStops, 0);
});
test('runtime capture error clears partial chunks and restores ready UI', () => {
  const h = harness(); h.studio.toggleLiveRecord(); h.studio.liveRecChunks = ['partial']; h.recorder().onerror();
  assert.equal(h.studio.liveRecChunks.length, 0); assert.equal(h.studio.liveRecActive, false);
  assert.equal(h.events.microphoneStops, 0); assert.match(h.events.messages.at(-1), /capture error/);
});
