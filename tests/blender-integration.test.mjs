import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const bridgeSource = await readFile(new URL("../stage3d-blender-export.js", import.meta.url), "utf8");
const start = html.indexOf("    function exportSceneToBlender() {");
const end = html.indexOf("\n    function appendBlenderExportControls(", start);
assert.ok(start >= 0 && end > start);
const exportFunction = html.slice(start, end);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+WdZbrcAAAAASUVORK5CYII=";
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const plain = value => JSON.parse(JSON.stringify(value));

function geometry() {
  return { sourceData: { verts: new Float32Array([
    -1, 0, -1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0.5, 1, 1, 0, -1, 0, 1, 0, 1, 0
  ]), indices: new Uint16Array([0, 1, 2]) } };
}

function harness({ webgl = true, missingModule = false, captured = false } = {}) {
  const logs = { rendered: [], built: [], stage: 0, downloads: [], arguments: [], toasts: [], chats: [], imageReads: [] };
  const localCanvas = name => ({ toDataURL() { logs.imageReads.push(name); return PNG; } });
  const project = {
    name: "Studio export fixture", fps: 30, apiKey: "CREDENTIAL_NEVER_EXPORT",
    objects: [{ id: "object-1", name: "Subject mesh", type: "box", pos: [0, 0, 0], material: {} }]
  };
  const state = { enabled: captured, scale: 1.5, yaw: 35, yOffset: 0.2, hideDefaultFloor: true };
  const cap = captured ? { canvases: { main: localCanvas("room-main"), floor: localCanvas("room-floor") }, textures: {} } : null;
  const cam = { yaw: 25, pitch: 15, dist: 6, target: [0, 0.5, 0], roll: 12, fov: 44 };
  const lighting = { backdrop: "obsidian", floorMode: "grid", floorY: -1.05, floorRoughness: 0.3 };
  const post = { dofStrength: 0.4, focusDist: 4.2, autoFocus: false };
  const floor = geometry(), cylinder = geometry(), room = geometry();
  let draws = [{ kind: "mesh", mesh: geometry(), obj: project.objects[0], M: I.slice(), mat: { color: "#abcdef" } }];
  const context = vm.createContext({
    TextEncoder, btoa, atob, console,
    engine: { ok: webgl, width: 960, height: 540, meshes: { floor, cylinder } },
    currentTime: 2.5, audioEngine: { level: 0.3 }, project, selectedObjId: null,
    DEG2RAD: Math.PI / 180,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    renderFrame: (...args) => logs.rendered.push(args),
    evaluateCamera: () => cam,
    evaluateLighting: () => lighting,
    evaluatePost: () => post,
    evaluateObjectTransform: obj => ({ pos: obj.pos, rot: [0, 0, 0], scale: [1, 1, 1] }),
    walkMode: { active: false, getViewVectors: () => ({ eye: [2, 3, 4], target: [2, 3, 0], yaw: 87 }) },
    ensureEnvStageState: () => state,
    envStageStudio: {
      getActiveCapture: () => cap,
      ensureStageMeshes() { logs.stage++; },
      meshes: [{ mesh: room, slot: "main", isFloor: false }, { mesh: room, slot: "floor", isFloor: true }]
    },
    buildDrawList: (...args) => { logs.built.push(args); return draws; },
    BACKDROPS: {
      obsidian: { chroma: false, floorCol: [0.024, 0.030, 0.044], sky: [0.2, 0.3, 0.4] },
      green: { chroma: true, floorCol: [0, 0.69, 0.25], sky: [0, 0.69, 0.25] }
    },
    mat4TRS(position, rotation, scale) {
      const a = rotation[1] * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      return [c * scale[0], 0, -s * scale[0], 0, 0, scale[1], 0, 0,
        s * scale[2], 0, c * scale[2], 0, ...position, 1];
    },
    textureCache: new Map(),
    roomObjectScanner: { propAssets: new Map() },
    geminiStudio: { addChat: (...args) => logs.chats.push(args),
      callGemini() { throw new Error("The export must never call a provider"); } },
    showToast: message => logs.toasts.push(message),
    fetch() { throw new Error("The export must never use network access"); },
    navigator: { mediaDevices: { getUserMedia() { throw new Error("The export must never request camera permission"); } } },
    localStorage: { getItem() { throw new Error("No credential lookup"); } }
  });
  vm.runInContext(bridgeSource, context);
  const api = context.Stage3DBlender;
  context.Stage3DBlender = missingModule ? undefined : {
    ...api,
    createPython(value) { logs.arguments.push(value); return api.createPython(value); },
    downloadPython(result) { logs.downloads.push(result); }
  };
  vm.runInContext(exportFunction + "\nglobalThis.runExport = exportSceneToBlender;", context);
  return { context, logs, project, state, cam, lighting, post, cap, localCanvas,
    setDraws(value) { draws = value; }, draws: () => draws };
}

test("real studio integration includes the displayed default floor and reports actual export counts", () => {
  const h = harness();
  const before = plain(h.project);
  h.context.runExport();
  assert.equal(h.logs.downloads.length, 1);
  const result = h.logs.downloads[0];
  assert.equal(result.stats.objects, 2);
  assert.equal(result.stats.textures, 0);
  const floor = h.logs.arguments[0].draws.find(d => d.name === "Stage Floor");
  assert.equal(floor.mesh, h.context.engine.meshes.floor);
  assert.equal(floor.M[13], -1.05);
  assert.equal(floor.mat.opacity, 0.94);
  assert.deepEqual(plain(floor.mat.color), [0.024, 0.030, 0.044]);
  assert.ok(result.warnings.some(w => w.includes("floor pattern")));
  assert.match(h.logs.chats[0][1], /2 mesh objects, 0 packed images/);
  assert.match(h.logs.toasts[0], /downloaded \(2 mesh objects\)/);
  assert.deepEqual(h.logs.rendered, [[2.5, true]]);
  assert.deepEqual(h.logs.built, [[2.5, 25]]);
  assert.deepEqual(plain(h.project), before);
});

test("captured room surfaces preserve evaluated transforms and local images; hidden default floor stays hidden", () => {
  const h = harness({ captured: true });
  h.context.runExport();
  assert.equal(h.logs.downloads.length, 1);
  const args = h.logs.arguments[0], result = h.logs.downloads[0];
  assert.equal(h.logs.stage, 1);
  assert.equal(args.environmentMeshes.length, 2);
  assert.equal(args.draws.some(d => d.name === "Stage Floor"), false);
  assert.equal(result.stats.objects, 3);
  assert.equal(result.stats.textures, 1, "identical image bytes are packed once");
  assert.ok(Math.abs(args.environmentMeshes[0].M[13] - (-1.05 + 0.2 - 0.004)) < 1e-9);
  assert.equal(args.environmentMeshes[0].doubleSided, true);
  assert.equal(args.environmentMeshes[0].unlitTex, true);
  assert.deepEqual(h.logs.imageReads, ["room-main", "room-floor"]);
  assert.ok(result.warnings.some(w => w.includes("perspective calibration")));
});

test("captured room plus visible default floor uses renderer opacity; chroma backdrop excludes the room", () => {
  const h = harness({ captured: true });
  h.state.hideDefaultFloor = false;
  h.context.runExport();
  let args = h.logs.arguments[0];
  assert.equal(args.draws.find(d => d.name === "Stage Floor").mat.opacity, 0.35);
  h.lighting.backdrop = "green";
  h.state.hideDefaultFloor = true;
  h.context.runExport();
  args = h.logs.arguments[1];
  assert.equal(args.environmentMeshes.length, 0);
  assert.equal(args.draws.find(d => d.name === "Stage Floor").mat.opacity, 0.94);
  assert.equal(h.logs.stage, 1, "hidden room is not rebuilt");
});

test("live webcam/video planes and generated contact shadows are excluded before image readback", () => {
  const h = harness();
  const webcamTexture = {};
  const webcamCanvas = { toDataURL() { throw new Error("PRIVATE_WEBCAM_MUST_NOT_BE_READ"); } };
  h.context.textureCache.set("webcam-canary", { tex: webcamTexture, canvas: webcamCanvas });
  const live = { kind: "chroma_subject", mesh: {}, tex: webcamTexture, obj: { id: "presenter", type: "video_subject" }, M: I };
  const videoMesh = { ...live, kind: "mesh" };
  const shadow = { kind: "mesh", mesh: h.context.engine.meshes.cylinder, obj: null, transparent: true, castShadow: false, M: I };
  h.setDraws([h.draws()[0], live, videoMesh, shadow]);
  h.context.runExport();
  assert.equal(h.logs.downloads.length, 1);
  const result = h.logs.downloads[0];
  assert.equal(result.stats.objects, 2);
  assert.equal(result.stats.textures, 0);
  assert.ok(result.warnings.some(w => w.includes("subject layers") && w.includes("excluded")));
  assert.ok(!JSON.stringify(result.snapshot).includes("presenter"));
  assert.ok(!JSON.stringify(result.snapshot).includes("CREDENTIAL_NEVER_EXPORT"));
  assert.equal(h.logs.arguments[0].getTextureSource(live), null);
});

test("saved local prop and title images are embedded without any live camera/provider access", () => {
  const h = harness();
  const prop = { id: "prop", name: "Captured Prop", type: "captured_prop", params: { propKey: "saved-prop" } };
  const tex = {};
  h.context.roomObjectScanner.propAssets.set("saved-prop", { canvas: h.localCanvas("prop") });
  h.context.textureCache.set("title", { tex, canvas: h.localCanvas("title") });
  h.setDraws([
    { kind: "mesh", mesh: geometry(), obj: prop, M: I, tex: {}, mat: {} },
    { kind: "mesh", mesh: geometry(), obj: { name: "Title", type: "title_card" }, M: I, tex, mat: {}, unlitTex: true }
  ]);
  h.context.runExport();
  assert.equal(h.logs.downloads.length, 1);
  assert.deepEqual(h.logs.imageReads, ["prop", "title"]);
  assert.equal(h.logs.downloads[0].stats.objects, 3);
  assert.equal(h.logs.downloads[0].stats.textures, 1);
});

test("walk camera, portrait FOV, autofocus and ambient match use the displayed evaluated values", () => {
  const h = harness();
  h.context.walkMode.active = true;
  h.context.engine.width = 540; h.context.engine.height = 960;
  h.post.autoFocus = true;
  h.context.selectedObjId = "object-1";
  h.project.objects[0].pos = [2, 3, 0];
  h.lighting._matchedAmbientSky = [0.6, 0.7, 0.8];
  h.lighting._matchWeight = 0.5;
  h.context.runExport();
  const args = h.logs.arguments[0], snapshot = h.logs.downloads[0].snapshot;
  assert.deepEqual(plain(args.camera.eye), [2, 3, 4]);
  assert.deepEqual(plain(args.camera.target), [2, 3, 0]);
  assert.deepEqual(plain(args.camera.up), [0, 1, 0]);
  assert.ok(Math.abs(args.camera.fov - 69.55684071468201) < 1e-9);
  assert.equal(snapshot.camera.dof.focusDistance, 4);
  assert.deepEqual(h.logs.built, [[2.5, 87]]);
  assert.deepEqual(plain(args.worldColor), [0.4, 0.5, 0.6000000000000001]);
});

test("missing WebGL or module and invalid geometry fail gracefully without downloading a partial file", () => {
  for (const options of [{ webgl: false }, { missingModule: true }]) {
    const h = harness(options);
    assert.doesNotThrow(() => h.context.runExport());
    assert.equal(h.logs.rendered.length, 0);
    assert.equal(h.logs.downloads.length, 0);
    assert.equal(h.logs.arguments.length, 0);
    assert.match(h.logs.toasts[0], options.webgl === false ? /WebGL2-capable/ : /module did not load/);
  }
  const h = harness();
  h.setDraws([{ ...h.draws()[0], mesh: {} }]);
  assert.doesNotThrow(() => h.context.runExport());
  assert.equal(h.logs.downloads.length, 0);
  assert.equal(h.logs.chats.length, 0);
  assert.match(h.logs.toasts[0], /CPU mesh data/);
});

test("an empty set exports camera and lights with a clear zero-mesh note", () => {
  const h = harness();
  h.setDraws([]);
  h.lighting.floorMode = "none";
  h.context.runExport();
  assert.equal(h.logs.downloads[0].stats.objects, 0);
  assert.ok(h.logs.downloads[0].warnings.some(w => w.includes("only the editable camera and lights")));
  assert.match(h.logs.chats[0][1], /0 mesh objects/);
});
