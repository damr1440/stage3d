import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../stage3d-blender-export.js";
import { JPEG } from "./helpers.mjs";

const api = globalThis.Stage3DBlender;
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const RED_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+WdZbrcAAAAASUVORK5CYII=";

function mesh() {
  return { sourceData: {
    verts: new Float32Array([
      -1, 0, -1, 0, 1, 0, 0, 0,
      0, 0, 1, 0, 1, 0, 0.5, 1,
      1, 0, -1, 0, 1, 0, 1, 0
    ]),
    indices: new Uint16Array([0, 1, 2])
  } };
}

function draw(overrides = {}) {
  return {
    kind: "mesh", mesh: mesh(), M: I.slice(),
    obj: { id: "mesh-1", name: "Editable mesh", type: "custom_obj", visible: true },
    mat: { color: "#808080", metallic: 0.4, roughness: 0.3, clearcoat: 0.2,
      clearcoatRough: 0.12, emissive: "#ff0000", emissiveStrength: 0.5, opacity: 0.8 },
    castShadow: true, ...overrides
  };
}

function input(overrides = {}) {
  return {
    project: { name: "Blender Test", fps: 24 },
    draws: [draw()], time: 2,
    camera: { eye: [0, 3, 4], target: [0, 0, 0], up: [0, 1, 0],
      fov: 40, width: 800, height: 450 },
    lighting: { keyIntensity: 2, rimIntensity: 0.5, fillIntensity: 0.2, accentIntensity: 0.1 },
    post: { dofStrength: 0.5, focusDist: 5, apertureFstop: 2.8 },
    ...overrides
  };
}

function near(actual, expected, epsilon = 1e-6) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < epsilon,
    String(actual) + " differs from " + String(expected) + " at " + i));
}

function decoded(script) {
  const match = /base64\.b64decode\("([A-Za-z0-9+/=]+)", validate=True\)/.exec(script);
  assert.ok(match, "the script contains one safe base64 JSON payload");
  return JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
}

test("actual mesh arrays, normals, UVs and triangles become editable Blender data", () => {
  const source = draw();
  const before = Array.from(source.mesh.sourceData.verts);
  const snapshot = api.buildSnapshot(input({ draws: [source] }));
  assert.equal(snapshot.schema, api.SCHEMA);
  near(snapshot.meshes[0].vertices, [-1, 1, 0, 0, -1, 0, 1, 1, 0]);
  near(snapshot.meshes[0].normals, [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  assert.deepEqual(snapshot.meshes[0].triangles, [0, 1, 2]);
  assert.deepEqual(snapshot.meshes[0].uvs, [0, 0, 0.5, 1, 1, 0]);
  assert.deepEqual(Array.from(source.mesh.sourceData.verts), before, "source geometry is not modified");
  assert.deepEqual(snapshot.stats, { objects: 1, meshes: 1, vertices: 3, triangles: 1, textures: 0, textureBytes: 0 });
});

test("axis conversion preserves affine world transforms including rotation and nonuniform scale", () => {
  const M = [0, 0, -2, 0, 0, 3, 0, 0, 4, 0, 0, 0, 7, 8, 9, 1];
  const snapshot = api.buildSnapshot(input({ draws: [draw({ M })] }));
  const out = snapshot.objects[0].matrix;
  near(out.slice(12, 15), [7, -9, 8]);
  const transform = (m, p) => [0, 1, 2].map(r =>
    m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  const point = [0.7, -1.2, 3.4];
  const world = transform(M, point);
  near(transform(out, [point[0], -point[2], point[1]]), [world[0], -world[2], world[1]]);
});

test("mesh instances share geometry while retaining independent materials and transforms", () => {
  const shared = mesh();
  const a = draw({ mesh: shared, mat: { color: "#ff0000" } });
  const b = draw({ mesh: shared, M: I.map((v, i) => i === 12 ? 3 : v), mat: { color: "#0000ff" } });
  const snapshot = api.buildSnapshot(input({ draws: [a, b] }));
  assert.equal(snapshot.objects.length, 2);
  assert.equal(snapshot.meshes.length, 1);
  assert.equal(snapshot.materials.length, 2);
  assert.equal(snapshot.objects[0].mesh, snapshot.objects[1].mesh);
  assert.notEqual(snapshot.objects[0].material, snapshot.objects[1].material);
  assert.equal(snapshot.objects[1].matrix[12], 3);
});

test("vertex shader taper and twist are baked at the snapshot time without changing source buffers", () => {
  const geom = { verts: [1, 2, 3, 0, 1, 0, 0, 0, 2, 2, 3, 0, 1, 0, 1, 0, 1, 3, 3, 0, 1, 0, 0, 1],
    indices: [0, 1, 2] };
  const snapshot = api.buildSnapshot(input({ draws: [draw({ mesh: geom, deform: { taper: 0.5, twist: Math.PI / 4 } })] }));
  near(snapshot.meshes[0].vertices.slice(0, 3), [-6, -2, 2]);
  assert.deepEqual(geom.verts.slice(0, 3), [1, 2, 3]);
  assert.ok(snapshot.warnings.some(w => w.includes("deformations are baked")));
});

test("camera pose, roll-up, vertical FOV, aspect and native DOF are retained", () => {
  const snapshot = api.buildSnapshot(input({
    camera: { eye: [1, 2, 3], target: [4, 5, 6], up: [0.5, 1, 0.25],
      fov: 57, width: 600, aspect: 0.75, apertureFstop: 1.4 },
    post: { dofStrength: 0.7, focusDist: 8 }
  }));
  near(snapshot.camera.eye, [1, -3, 2]);
  near(snapshot.camera.target, [4, -6, 5]);
  assert.equal(snapshot.camera.fov, 57);
  assert.deepEqual(snapshot.render, { width: 600, height: 800, fps: 24 });
  assert.deepEqual(snapshot.camera.dof, { enabled: true, focusDistance: 8, apertureFstop: 1.4 });
  assert.ok(!snapshot.warnings.some(w => w.includes("f-stop is an editable approximation")));
});

test("invalid geometry, transforms, camera and capacity are rejected before emitting a script", () => {
  assert.throws(() => api.createPython(input({ draws: [draw({ mesh: {} })] })), /CPU mesh data/);
  const badIndex = mesh(); badIndex.sourceData.indices = [0, 1, 9];
  assert.throws(() => api.createPython(input({ draws: [draw({ mesh: badIndex })] })), /Out-of-range/);
  const badFloat = mesh(); badFloat.sourceData.verts[0] = NaN;
  assert.throws(() => api.createPython(input({ draws: [draw({ mesh: badFloat })] })), /Non-finite/);
  assert.throws(() => api.createPython(input({ draws: [draw({ M: [1, 2] })] })), /transform/);
  assert.throws(() => api.createPython(input({ camera: { eye: [0, 0, 0], target: [0, 0, 0] } })), /must be different/);
  assert.throws(() => api.createPython(input({ camera: { eye: [0, 1, 0], target: [0, 0, 0], up: [0, 1, 0] } })), /parallel/);
  const oversized = { verts: { length: (api.LIMITS.vertices + 1) * 8 }, indices: [0, 1, 2] };
  assert.throws(() => api.createPython(input({ draws: [draw({ mesh: oversized })] })), /capacity/);
});

test("only explicit render data is exported; credentials and arbitrary project fields never enter the payload", () => {
  const attack = "'; __import__('os').system('touch /tmp/should_never_exist'); #";
  const result = api.createPython(input({
    project: { name: "中文 🎬 " + attack, apiKey: "SECRET_CANARY_1", systemPrompt: "PRIVATE_CANARY_2",
      gemini: { key: "SECRET_CANARY_3" }, credential: "SECRET_CANARY_4" },
    draws: [draw({ obj: { name: attack, id: "A", type: "box", accessToken: "SECRET_CANARY_5" } })]
  }));
  assert.ok(!result.script.includes(attack), "user names cannot enter Python source");
  assert.ok(!result.script.includes("SECRET_CANARY"));
  assert.ok(!JSON.stringify(decoded(result.script)).includes("CANARY"));
  assert.equal(decoded(result.script).name, "中文 🎬 " + attack);
  assert.equal(decoded(result.script).objects[0].name, attack);
  assert.ok(!/[\\/]/.test(result.filename));
  assert.ok(!/\b(eval|exec)\s*\(/.test(result.script), "the importer does not execute scene text");
  assert.ok(!/\b(import requests|urllib|subprocess|os\.system)\b/.test(result.script));
});

test("PNG image data is embedded, deduplicated and supplied by local callbacks only", () => {
  let calls = 0;
  const result = api.createPython(input({
    draws: [draw({ tex: {} }), draw({ tex: {} })],
    getTextureSource: () => { calls++; return RED_PNG; }
  }));
  assert.equal(calls, 2);
  assert.equal(result.snapshot.textures.length, 1);
  assert.equal(result.snapshot.materials[0].texture, 0);
  assert.equal(result.snapshot.stats.textureBytes, Buffer.from(RED_PNG.split(",")[1], "base64").length);
  assert.equal(decoded(result.script).textures[0].data, RED_PNG.split(",")[1]);
  assert.ok(result.script.includes("image.pack(data=raw, data_len=len(raw))"));
  assert.ok(!result.script.includes("bpy.data.images.load"), "no disk or network texture paths");
});

test("texture URLs, SVG, wrong magic and malformed base64 are rejected", () => {
  for (const textureSource of ["https://example.test/private.png", "file:///etc/passwd",
    "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,AAAA", "data:image/png;base64,%%%%",
    "data:image/png;base64,a"]) {
    assert.throws(() => api.createPython(input({ draws: [draw({ textureSource })] })), /image|Image|PNG|Texture|base64/);
  }
});

test("valid JPEGs are embedded while oversized decoded image dimensions are rejected", () => {
  const snapshot = api.buildSnapshot(input({ draws: [draw({ textureSource: "data:image/jpeg;base64," + JPEG })] }));
  assert.equal(snapshot.textures[0].mime, "image/jpeg");
  const bomb = Buffer.from(RED_PNG.split(",")[1], "base64");
  bomb.writeUInt32BE(200000, 16);
  assert.throws(() => api.createPython(input({
    draws: [draw({ textureSource: "data:image/png;base64," + bomb.toString("base64") })]
  })), /oversized texture image dimensions/);
});

test("missing or unreadable texture is explicitly reported while editable mesh data survives", () => {
  const missing = api.buildSnapshot(input({ draws: [draw({ tex: {} })] }));
  assert.equal(missing.objects.length, 1);
  assert.equal(missing.textures.length, 0);
  assert.ok(missing.warnings.some(w => w.includes("No local texture source")));
  const blocked = api.buildSnapshot(input({
    getTextureSource: () => { throw new DOMException("Blocked", "SecurityError"); }
  }));
  assert.equal(blocked.objects.length, 1);
  assert.ok(blocked.warnings.some(w => w.includes("could not be read locally")));
});

test("room geometry, texture orientation, shader limits and unsupported effects are explicit", () => {
  const result = api.buildSnapshot(input({
    draws: [draw({ kind: "particles" }), draw({ obj: { visible: false } })],
    environmentMeshes: [draw({ name: "Room floor", textureSource: { dataUrl: RED_PNG, flipV: true },
      mat: { iridescence: 1 }, unlitTex: true })],
    post: { bloom: 0.5, dofStrength: 0.7 }
  }));
  assert.equal(result.objects.length, 1);
  assert.equal(result.objects[0].role, "room");
  assert.equal(result.objects[0].name, "Room floor");
  assert.deepEqual(result.meshes[0].uvs, [0, 1, 0.5, 0, 1, 1]);
  assert.ok(result.warnings.some(w => w.includes("particle fields are omitted")));
  assert.ok(result.warnings.some(w => w.includes("perspective calibration")));
  assert.ok(result.warnings.some(w => w.includes("iridescence")));
  assert.ok(result.warnings.some(w => w.includes("post effects")));
  assert.ok(result.warnings.some(w => w.includes("f-stop")));
});

test("camera samples are sorted, converted and reject duplicate animation frames", () => {
  const samples = [
    { frame: 30, eye: [0, 2, 8], target: [0, 0, 0], fov: 60 },
    { frame: 1, eye: [0, 3, 4], target: [0, 0, 0], fov: 40 }
  ];
  const snapshot = api.buildSnapshot(input({ cameraSamples: samples }));
  assert.deepEqual(snapshot.cameraSamples.map(s => s.frame), [1, 30]);
  near(snapshot.cameraSamples[1].eye, [0, -8, 2]);
  assert.throws(() => api.buildSnapshot(input({ cameraSamples: [samples[0], samples[0]] })), /duplicate/);
});

test("creating a script performs no browser download; downloadPython is explicit", () => {
  const result = api.createPython(input());
  assert.equal(typeof result.script, "string");
  assert.ok(result.script.includes("bpy.data.scenes.new"));
  assert.ok(!result.script.includes("bpy.ops.object.delete"));
  assert.ok(!result.script.includes("save_as_mainfile"));
  assert.throws(() => api.downloadPython(result), /require a browser/);
});

const blenderAvailable = spawnSync("blender", ["--version"], { encoding: "utf8", timeout: 10000 }).status === 0;

test("Blender 4.3+ imports actual mesh, packed image, PBR, camera animation and DOF without deleting existing data",
  { skip: !blenderAvailable || process.env.STAGE3D_SKIP_BLENDER_SMOKE === "1", timeout: 120000 }, () => {
    const temporary = mkdtempSync(join(tmpdir(), "stage3d-blender-test-"));
    try {
      const shared = mesh();
      const result = api.createPython(input({
        draws: [
          draw({ mesh: shared, textureSource: RED_PNG, mat: { color: "#ffffff", metallic: 0.4, roughness: 0.3 },
            obj: { name: "Texture ✦", id: "A", type: "custom_obj" } }),
          draw({ mesh: shared, M: I.map((v, i) => i === 12 ? 3 : v), mat: { color: "#0000ff" },
            obj: { name: "Colored clone", id: "B", type: "box" } })
        ],
        environmentMeshes: [draw({ name: "Room surface", textureSource: RED_PNG, unlitTex: true })],
        cameraSamples: [
          { frame: 1, eye: [0, 3, 4], target: [0, 0, 0], up: [0, 1, 0], fov: 40 },
          { frame: 25, eye: [1, 3, 4], target: [0, 0, 0], up: [0, 1, 0], fov: 50 }
        ]
      }));
      const validations = [
        "assert bpy.data.objects.get('SENTINEL_EXISTING') is not None",
        "assert bpy.data.scenes.get('Scene') is not None",
        "assert scene.get('stage3d_import_complete') is True",
        "assert len(created_objects) == 3",
        "assert len(meshes) == 2",
        "assert created_objects[0].data == created_objects[1].data",
        "assert created_objects[0].material_slots[0].material != created_objects[1].material_slots[0].material",
        "assert abs(created_objects[1].matrix_world.translation.x - 3.0) < 1e-6",
        "assert len(created_objects[0].data.vertices) == 3",
        "assert len(created_objects[0].data.polygons) == 1",
        "assert len(created_objects[0].data.uv_layers) == 1",
        "assert created_objects[0].data.has_custom_normals",
        "assert images[0].packed_file is not None",
        "assert images[0].size[:] == (2, 2)",
        "assert images[0].pixels[0] > 0.99 and images[0].pixels[1] < 0.01",
        "assert abs(camera.location.y + 4.0) < 1e-5 and abs(camera.location.z - 3.0) < 1e-5",
        "assert abs(camera_data.angle_y - math.radians(40)) < 1e-5",
        "assert camera_data.dof.use_dof",
        "assert abs(camera_data.dof.focus_distance - 5.0) < 1e-5",
        "assert abs(camera_data.dof.aperture_fstop - 2.8) < 1e-5",
        "assert scene.frame_start == 1 and scene.frame_end == 25",
        "assert len(room_collection.objects) == 1",
        "assert len(lights_collection.objects) == 5",
        "projection = camera.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(), x=800, y=450)",
        "assert abs(projection[1][1] - 1.0 / math.tan(math.radians(40) / 2.0)) < 1e-5",
        "scene.frame_set(25)",
        "assert abs(camera.location.x - 1.0) < 1e-5",
        "assert abs(camera_data.angle_y - math.radians(50)) < 1e-5",
        "print('STAGE3D_NATIVE_ASSERTIONS_OK')"
      ].join("\n");
      const scriptPath = join(temporary, "native-test.py");
      writeFileSync(scriptPath, "import bpy\nsentinel=bpy.data.objects.new('SENTINEL_EXISTING', None)\nbpy.context.scene.collection.objects.link(sentinel)\n" +
        result.script + "\n" + validations + "\n");
      const run = spawnSync("blender", ["--background", "--factory-startup", "--python-exit-code", "1", "--python", scriptPath],
        { encoding: "utf8", timeout: 100000, maxBuffer: 4 * 1024 * 1024 });
      assert.equal(run.status, 0, "Blender failed:\n" + run.stdout + "\n" + run.stderr);
      assert.match(run.stdout, /STAGE3D_IMPORT_OK/);
      assert.match(run.stdout, /STAGE3D_NATIVE_ASSERTIONS_OK/);
      assert.doesNotMatch(run.stdout + run.stderr, /Traceback|AssertionError/);
    } finally { rmSync(temporary, { recursive: true, force: true }); }
  });
