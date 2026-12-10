import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const context = vm.createContext({});
vm.runInContext(await readFile(new URL('../stage3d-video-tools.js', import.meta.url), 'utf8'), context);
const tools = context.Stage3DVideoTools;
const plain = value => JSON.parse(JSON.stringify(value));
const room = () => ({ setName: 'Room', width: 12, height: 6, depth: 10,
  corners: { tl: [0.2, 0.2], tr: [0.8, 0.2], bl: [0.2, 0.7], br: [0.8, 0.7] },
  objects: [{ name: 'Wall art', u0: 0.3, v0: 0.3, u1: 0.5, v1: 0.5, shape: 'box_3d' }],
  camera: { fov: 35, yaw: 12, pitch: -4, roll: 2, dist: 9, target: [0, 1, -2], focusDist: 7, focusRange: 2, dofStrength: 0.4 },
  lighting: { keyColor: '#FFAA11', keyIntensity: 2.2, keyAzimuth: 30, fillIntensity: 0.3, shadowSoftness: 2 } });
const objects = () => [
  { id: 'a', name: 'Studio Plant', type: 'box', pos: [0, 1, -2], scale: [1, 1, 1], rot: [0, 0, 0], material: { color: '#123456' } },
  { id: 'b', name: 'Wall Lamp', type: 'box', pos: [2, 2, -3], scale: [1, 1, 1], rot: [0, 0, 0], material: { color: '#ffffff' } },
  { id: 'cam', name: 'Presenter', type: 'video_subject', pos: [0, 0, 0], scale: [1, 1, 1], material: {} }
];

test('valid architecture preserves camera/DOF and professional light estimates', () => {
  const p = tools.normalizeArchitecturePlan(room());
  assert.deepEqual(plain(p.camera), room().camera);
  assert.equal(p.lighting.keyColor, '#ffaa11');
  assert.equal(p.lighting.shadowSoftness, 2);
  assert.equal(p.objects[0].shape, 'box_3d');
});

for (const [label, alter] of [
  ['NaN dimension', p => { p.width = NaN; }],
  ['string dimension', p => { p.depth = '12'; }],
  ['crossed corners', p => { p.corners.tr = [0.1, 0.2]; }],
  ['incomplete corners', p => { delete p.corners.bl; }],
  ['infinite camera', p => { p.camera.fov = Infinity; }],
  ['empty object bounds', p => { p.objects[0].u1 = 0.1; }],
  ['executable object shape', p => { p.objects[0].shape = '<script>'; }],
  ['oversized object list', p => { p.objects = Array(13).fill(p.objects[0]); }],
  ['CSS light color', p => { p.lighting.keyColor = 'url(https://example.invalid)'; }]
]) test(`rejects ${label} before reconstruction`, () => { const p = room(); alter(p); assert.throws(() => tools.normalizeArchitecturePlan(p)); });

test('camera calibration bounds finite values and never copies unknown fields', () => {
  assert.deepEqual(plain(tools.normalizeCameraCalibration({ fov: 200, dist: -5, dofStrength: 8, focusRange: 0, apiKey: 'private', target: [99, -99, 0] })),
    { fov: 90, dist: 0.5, dofStrength: 1, focusRange: 0.1, target: [50, -50, 0] });
});

test('director uses object IDs; changes are pure and bounded in absolute scene scale', () => {
  const original = objects();
  const plan = tools.normalizeDirectorPlan({ moveObjects: [{ matchName: 'plant', deltaPos: [0, 0, 0] }],
    scaleObjects: [{ objectId: 'a', factor: 2 }], recolorObjects: [{ matchName: 'lamp', color: '#ABCDEF' }] }, original);
  const result = tools.applyObjectEdits(original, plan);
  assert.deepEqual(plain(result[0].pos), [0, 1, -2]);
  assert.deepEqual(plain(result[0].scale), [2, 2, 2]);
  assert.equal(result[1].material.color, '#abcdef');
  assert.equal(original[0].scale[0], 1);
  let grown = result;
  for (let i = 0; i < 12; i++) grown = tools.applyObjectEdits(grown, plan);
  assert.equal(grown[0].scale[0], 12);
});

test('empty, ambiguous, missing, and presenter selectors are rejected atomically', () => {
  for (const name of ['', 'missing', 'presenter']) assert.throws(() => tools.normalizeDirectorPlan({ removeObjects: [name] }, objects()));
  const ambiguous = [...objects(), { ...objects()[0], id: 'another' }];
  assert.throws(() => tools.normalizeDirectorPlan({ moveObjects: [{ matchName: 'plant', deltaPos: [1, 0, 0] }] }, ambiguous));
  assert.throws(() => tools.normalizeDirectorPlan({ removeObjects: ['cam'] }, objects()));
});

test('remote camera flags require booleans and explicit camera intent', () => {
  assert.throws(() => tools.normalizeDirectorPlan({ putMeInSet: 'yes' }, objects(), 'add a plant'));
  assert.equal(tools.normalizeDirectorPlan({ putMeInSet: true }, objects(), 'add a plant').putMeInSet, false);
  assert.equal(tools.normalizeDirectorPlan({ putMeInSet: true }, objects(), 'Put me in the set').putMeInSet, true);
  assert.equal(tools.normalizeDirectorPlan({ enableVirtualCam: true }, objects(), 'Start my webcam').enableVirtualCam, true);
});

test('invalid numeric edits and excessive action lists reject the entire plan', () => {
  for (const raw of [
    { moveObjects: [{ matchName: 'plant', deltaPos: [NaN, 0, 1] }] },
    { moveObjects: [{ matchName: 'plant', deltaPos: [1, 0] }] },
    { scaleObjects: [{ matchName: 'plant', factor: '2' }] },
    { addFurniture: Array(5).fill('plant') },
    { removeObjects: Array(9).fill('lamp') },
    { addFurniture: ['dog'] },
    { wallArtStyle: 'unrecognized' }
  ]) assert.throws(() => tools.normalizeDirectorPlan(raw, objects()));
});

test('local move/remove/scale/rotate intent identifies objects without adding furniture', () => {
  const o = objects();
  assert.deepEqual(plain(tools.localObjectIntent('move the plant left', o)), { kind: 'move', objectId: 'a', value: [-0.75, 0, 0] });
  assert.equal(tools.localObjectIntent('remove the lamp', o).objectId, 'b');
  assert.equal(tools.localObjectIntent('scale selected 1.2', o, 'a').value, 1.2);
  assert.equal(tools.localObjectIntent('rotate the plant 30 degrees', o).value, 30);
  assert.equal(tools.localObjectIntent('add a plant', o), null);
  assert.equal(tools.localObjectIntent('remove my background', o), null);
  assert.ok(tools.localObjectIntent('move unknown left', o).error);
});

test('36mm sensor-width lens conversion produces a narrower view for longer lenses', () => {
  const wide = tools.verticalFov(24), normal = tools.verticalFov(35), portrait = tools.verticalFov(85);
  assert.ok(Math.abs(wide - 45.747) < 0.01);
  assert.ok(wide > normal && normal > portrait);
  assert.equal(portrait, 18); // renderer-supported lower bound
  assert.throws(() => tools.verticalFov(0));
});

function raster(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, v = pixel(x, y); data.set([v, v, v, 255], at);
  }
  return { data, width, height };
}
test('reference blur metric distinguishes sharp edges, smooth gradients, flat and unavailable input', () => {
  const edge = raster(32, 18, x => x < 16 ? 0 : 255);
  const blurred = raster(32, 18, x => Math.max(0, Math.min(255, (x - 10) * 25.5)));
  assert.ok(tools.imageSharpness(edge, false) > tools.imageSharpness(blurred, false));
  assert.equal(tools.imageSharpness(raster(32, 18, () => 120)), 0);
  assert.equal(tools.imageSharpness(null), null);
  assert.equal(tools.imageSharpness({ width: 8, height: 8, data: new Uint8ClampedArray(2) }), null);
});

test('background blur metric can exclude the center presenter', () => {
  const face = raster(40, 30, (x, y) => x > 15 && x < 25 && y > 6 && y < 24 ? 255 : 0);
  assert.ok(tools.imageSharpness(face, false) > 0);
  assert.equal(tools.imageSharpness(face, true), 0);
});

test('walk bounds follow scaled, rotated room geometry and floor offsets', () => {
  const stage = { width: 10, height: 6, depth: 12, scale: 2, yaw: 0, yOffset: 1 };
  assert.deepEqual(plain(tools.boundWalkPosition([100, -100, 100], stage, -1)), [9.78, 0.4, 9.86]);
  const rotated = tools.boundWalkPosition([100, 2, 0], { ...stage, yaw: 90 });
  assert.ok(rotated[0] < 10 && Math.abs(rotated[2]) < 0.001);
  assert.throws(() => tools.boundWalkPosition([NaN, 2, 0], stage));
});

test('module exposes no networking, storage or credential API', () => {
  assert.equal('fetch' in context, false);
  assert.equal('localStorage' in context, false);
  assert.equal(Object.isFrozen(tools), true);
  assert.equal('apiKey' in tools, false);
});
