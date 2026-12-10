/* Stage3D: an offline, editable Blender snapshot bridge.
 *
 * Browser API:
 *   const result = Stage3DBlender.createPython({
 *     project, time, audioLevel, draws: buildDrawList(time, cameraYaw),
 *     camera: { eye, target, up, fov, width, height },
 *     lighting: evaluateLighting(time), post: evaluatePost(time),
 *     environmentMeshes: [{ mesh, M, name, textureSource: localCanvas }],
 *     getMeshData: mesh => mesh.sourceData,
 *     getTextureSource: draw => localCanvasOrPngDataURL
 *   });
 *   // Only in response to the user's Export action:
 *   Stage3DBlender.downloadPython(result);
 *
 * Mesh data uses Stage3D's [position(3), normal(3), uv(2)] vertex layout.
 * Matrices are column-major. FOV is vertical, in degrees. Images must be
 * local PNG/JPEG data URLs or readable canvases; this module never fetches.
 * The fixed Python importer parses base64 JSON, never evaluates scene text,
 * creates a new Blender scene, and packs image bytes without writing files.
 */
(function installStage3DBlender(root) {
  "use strict";

  const VERSION = "1.0.0";
  const SCHEMA = "stage3d.blender.snapshot.v1";
  const LIMITS = Object.freeze({
    objects: 5000,
    vertices: 1000000,
    triangles: 2000000,
    textures: 128,
    textureBytes: 16 * 1024 * 1024,
    totalTextureBytes: 64 * 1024 * 1024,
    jsonBytes: 128 * 1024 * 1024,
    cameraSamples: 7200
  });
  const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Right-handed Y-up -> right-handed Z-up: (x, y, z) -> (x, -z, y).
  const AXES = Object.freeze([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
  const AXES_INVERSE = Object.freeze([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
  const PI = Math.PI;
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  const number = (value, fallback = 0, low = -1e6, high = 1e6) =>
    Number.isFinite(value) ? clamp(value, low, high) : fallback;
  const label = (value, fallback) =>
    (typeof value === "string" && value.trim() ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200) : fallback);

  function vector(value, fallback, name) {
    if (value == null) return fallback.slice();
    if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== 3 ||
        !Array.from(value).every(v => Number.isFinite(v) && Math.abs(v) <= 1e6)) {
      throw new TypeError("Invalid " + name + ": expected three finite coordinates.");
    }
    return Array.from(value);
  }

  function unit(v, fallback = [0, 1, 0]) {
    const size = Math.hypot(...v);
    return size > 1e-12 ? v.map(x => x / size) : fallback.slice();
  }

  function axis(v) { return [v[0], -v[2], v[1]]; }

  function multiply(a, b) {
    const out = new Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function convertMatrix(value) {
    const m = value == null ? IDENTITY.slice() : Array.from(value);
    if (m.length !== 16 || !m.every(v => Number.isFinite(v) && Math.abs(v) <= 1e6) ||
        Math.abs(m[3]) > 1e-6 || Math.abs(m[7]) > 1e-6 ||
        Math.abs(m[11]) > 1e-6 || Math.abs(m[15] - 1) > 1e-6) {
      throw new TypeError("Invalid object transform: expected a finite affine 4x4 matrix.");
    }
    return multiply(multiply(AXES, m), AXES_INVERSE);
  }

  function linearColor(value, fallback = [0.65, 0.65, 0.65]) {
    // Stage3D uses pow(sRGB, 2.2). Array-valued shader colors are already linear.
    if (Array.isArray(value) || ArrayBuffer.isView(value)) {
      return [0, 1, 2].map(i => number(value[i], fallback[i], 0, 100));
    }
    if (typeof value === "string") {
      let hex = value.trim().replace(/^#/, "");
      if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split("").map(c => c + c).join("");
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        return [0, 2, 4].map(i => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2));
      }
    }
    return fallback.slice();
  }

  function utf8Base64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    }
    return root.btoa(binary);
  }

  function parseTexture(source) {
    let dataURL = source;
    let flipV = false;
    if (source && typeof source === "object" && typeof source.dataUrl === "string") {
      dataURL = source.dataUrl;
      flipV = !!source.flipV;
    } else if (source && typeof source.toDataURL === "function") {
      dataURL = source.toDataURL("image/png");
    }
    if (typeof dataURL !== "string") {
      throw new TypeError("Texture export needs a local canvas or PNG/JPEG data URL.");
    }
    if (dataURL.length > Math.ceil(LIMITS.textureBytes / 3) * 4 + 128) {
      throw new RangeError("A texture exceeds the 16 MiB export limit.");
    }
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataURL);
    if (!match || match[2].length % 4 !== 0) {
      throw new TypeError("Only embedded PNG/JPEG textures are allowed; external URLs and paths are never loaded.");
    }
    let bytes;
    try { bytes = root.atob(match[2]); } catch {
      throw new TypeError("Invalid base64 image data.");
    }
    const png = match[1] === "png";
    const validMagic = png
      ? bytes.startsWith("\x89PNG\r\n\x1a\n")
      : bytes.charCodeAt(0) === 0xff && bytes.charCodeAt(1) === 0xd8 && bytes.charCodeAt(2) === 0xff;
    if (!validMagic || bytes.length > LIMITS.textureBytes) {
      throw new TypeError("Texture bytes do not match the permitted image format.");
    }
    // Bound decoded dimensions as well as compressed bytes. This avoids
    // handing a tiny compressed image with enormous dimensions to Blender.
    const byte = i => bytes.charCodeAt(i);
    let width = 0, height = 0;
    if (png && bytes.length >= 33 && bytes.slice(12, 16) === "IHDR") {
      const uint32 = i => byte(i) * 0x1000000 + byte(i + 1) * 0x10000 + byte(i + 2) * 0x100 + byte(i + 3);
      width = uint32(16); height = uint32(20);
    } else if (!png) {
      let offset = 2;
      while (offset + 3 < bytes.length) {
        if (byte(offset++) !== 0xff) break;
        while (byte(offset) === 0xff) offset++;
        const marker = byte(offset++);
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        const length = byte(offset) * 256 + byte(offset + 1);
        if (length < 2 || offset + length > bytes.length) break;
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
          height = byte(offset + 3) * 256 + byte(offset + 4);
          width = byte(offset + 5) * 256 + byte(offset + 6);
          break;
        }
        offset += length;
      }
    }
    if (!width || !height || width > 16384 || height > 16384 || width * height > 64 * 1024 * 1024) {
      throw new RangeError("Invalid or oversized texture image dimensions (maximum 16384 per side / 64 megapixels).");
    }
    return { mime: "image/" + match[1], data: match[2], bytes: bytes.length, flipV };
  }

  function deformVertex(position, normal, draw, time, audioLevel) {
    let [x, y, z] = position;
    let [nx, ny, nz] = normal;
    const deform = draw.deform || {};
    const taper = number(deform.taper), twist = number(deform.twist);
    const wave = number(deform.wave), audio = number(deform.audioSpike);
    if (Math.abs(taper) > 0.001) {
      const amount = Math.max(0.15, 1 + y * taper);
      x *= amount; z *= amount;
    }
    if (Math.abs(twist) > 0.001) {
      const angle = y * twist, c = Math.cos(angle), s = Math.sin(angle);
      [x, z] = [x * c - z * s, x * s + z * c];
      [nx, nz] = [nx * c - nz * s, nx * s + nz * c];
    }
    if (wave > 0.001) {
      x += Math.sin(y * 3.8 + time * 3) * wave * 0.25;
      z += Math.cos(y * 3.4 - time * 2.5) * wave * 0.25;
      [nx, ny, nz] = unit([
        nx + Math.cos(y * 3.8 + time * 3) * wave * 0.4,
        ny,
        nz - Math.sin(y * 3.4 - time * 2.5) * wave * 0.4
      ]);
    }
    if (audio > 0.001) {
      const sp = Math.sin(x * 5 + time * 4) * Math.cos(y * 5 - time * 3.5) * Math.sin(z * 5 + time * 3);
      const amount = audio * (0.25 + audioLevel * 1.15);
      const outward = unit([x + 0.0001, y + 0.0001, z + 0.0001]);
      x += outward[0] * sp * amount; y += outward[1] * sp * amount; z += outward[2] * sp * amount;
      const changedOutward = unit([x + 0.0001, y + 0.0001, z + 0.0001]);
      [nx, ny, nz] = unit([nx + changedOutward[0] * sp * amount * 1.4,
        ny + changedOutward[1] * sp * amount * 1.4, nz + changedOutward[2] * sp * amount * 1.4]);
    }
    const waveAmp = number(draw.waveAmp);
    if (waveAmp > 0.001) {
      const waveTime = time * number(draw.waveSpeed, 1);
      const a = x * 0.8 + waveTime * 1.4, b = z * 0.7 - waveTime * 1.1;
      y += Math.sin(a) * Math.cos(b) * waveAmp;
      const dx = 0.8 * Math.cos(a) * Math.cos(b) * waveAmp;
      const dz = -0.7 * Math.sin(a) * Math.sin(b) * waveAmp;
      [nx, ny, nz] = unit([nx - dx, ny, nz - dz]);
    }
    if (![x, y, z, nx, ny, nz].every(Number.isFinite)) {
      throw new RangeError("Mesh deformation produced non-finite coordinates.");
    }
    return { position: axis([x, y, z]), normal: axis(unit([nx, ny, nz])) };
  }

  function cameraSnapshot(camera, post, fallback = {}) {
    const c = camera || {};
    const target = vector(c.target, fallback.target || [0, 0, 0], "camera target");
    let eye;
    if (c.eye) eye = vector(c.eye, [0, 1, 6], "camera eye");
    else {
      const yaw = number(c.yaw, number(fallback.yaw, 0)) * PI / 180;
      const pitch = number(c.pitch, number(fallback.pitch, 10), -82, 82) * PI / 180;
      const distance = number(c.dist, number(fallback.dist, 6), 0.01, 1e5);
      eye = [target[0] + distance * Math.cos(pitch) * Math.sin(yaw),
        target[1] + distance * Math.sin(pitch),
        target[2] + distance * Math.cos(pitch) * Math.cos(yaw)];
    }
    if (Math.hypot(...eye.map((v, i) => v - target[i])) < 1e-7) {
      throw new TypeError("Camera eye and target must be different.");
    }
    const roll = number(c.roll, number(fallback.roll)) * PI / 180;
    const up = vector(c.up, [Math.sin(roll), Math.cos(roll), 0], "camera up");
    const view = unit(eye.map((v, i) => v - target[i]));
    const cross = [up[1] * view[2] - up[2] * view[1],
      up[2] * view[0] - up[0] * view[2], up[0] * view[1] - up[1] * view[0]];
    if (Math.hypot(...cross) < 1e-7) throw new TypeError("Camera up cannot be parallel to its viewing direction.");
    const focusDistance = number(c.focusDistance, number(post.focusDist, 5.5), 0.001, 1e5);
    const dofStrength = number(post.dofStrength, 0, 0, 2);
    const fstop = number(c.apertureFstop, number(post.apertureFstop, clamp(8 / (1 + 8 * dofStrength), 0.7, 128)), 0.1, 128);
    return {
      eye: axis(eye), target: axis(target), up: axis(unit(up)),
      fov: number(c.fov, number(fallback.fov, 40), 1, 160),
      near: number(c.near, 0.1, 0.001, 1e4), far: number(c.far, 100, 0.01, 1e6),
      dof: { enabled: c.dofEnabled == null ? dofStrength > 0.001 : !!c.dofEnabled,
        focusDistance, apertureFstop: fstop }
    };
  }

  function buildLights(lg, time, audioLevel) {
    const az = number(lg.keyAzimuth, 35) * PI / 180, el = number(lg.keyElevation, 45) * PI / 180;
    const key = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    const rimAz = (number(lg.keyAzimuth, 35) + number(lg.rimAzimuthOffset, 180)) * PI / 180;
    const fillAz = (number(lg.keyAzimuth, 35) - 100) * PI / 180;
    const sun = (name, direction, color, energy) => ({
      name, type: "SUN", direction: axis(unit(direction)), color: linearColor(color, [1, 1, 1]),
      energy: number(energy, 0, 0, 100), angle: number(lg.shadowSoftness, 1, 0, 10) * 0.03
    });
    const lights = [
      sun("Key", key, lg.keyColor || "#ffffff", number(lg.keyIntensity, 2.5)),
      sun("Rim", [Math.sin(rimAz) * 0.9, Math.max(0.25, key[1] * 0.55), Math.cos(rimAz) * 0.9],
        lg.rimColor || "#a5b4fc", number(lg.rimIntensity, 1)),
      sun("Fill", [Math.sin(fillAz) * 0.85, 0.35, Math.cos(fillAz) * 0.85],
        lg.fillColor || "#64748b", number(lg.fillIntensity, 0.45))
    ];
    let point = vector(lg.accentPos, [2.2, 1.4, 1.8], "accent position");
    if (lg.accentOrbit) {
      const radius = Math.max(1.8, Math.hypot(point[0], point[2]));
      const angle = Math.atan2(point[2], point[0]) + time * 0.95;
      point = [Math.cos(angle) * radius, point[1] + Math.sin(time * 1.4) * 0.35, Math.sin(angle) * radius];
    }
    lights.push({ name: "Accent", type: "POINT", position: axis(point),
      color: linearColor(lg.accentColor || "#f97316"),
      // Stage3D's shader intensity is not measured in watts. This explicit scale
      // is an editable starting point, not a claim of photometric equivalence.
      energy: number(lg.accentIntensity, 1, 0, 100) *
        (1 + audioLevel * number(lg.accentAudio, 0.25, 0, 10)) * 100,
      radius: 0.15 });
    return lights.filter(light => light.energy > 0);
  }

  function buildSnapshot(input = {}) {
    if (!input || typeof input !== "object") throw new TypeError("Export input is required.");
    const project = input.project || {}, post = input.post || project.post || {};
    const lighting = input.lighting || project.lighting || {};
    const time = number(input.time, 0, 0, 86400), audioLevel = number(input.audioLevel, 0, 0, 10);
    const warnings = new Set();
    if (Array.isArray(input.warnings)) {
      for (const note of input.warnings.slice(0, 30)) {
        if (typeof note === "string" && note.trim()) warnings.add(note.slice(0, 500));
      }
    }
    warnings.add("This is an editable snapshot at the selected time. Procedural motion, audio, footage playback and object animation are not transferred.");
    warnings.add("Blender lighting, tone mapping and depth of field differ from Stage3D's screen-space renderer; adjust the editable lights and camera for a final match.");
    const cameraInput = input.camera || project.camera || {};
    const width = Math.round(number(cameraInput.width ?? input.width, 1920, 16, 16384));
    const defaultHeight = cameraInput.aspect > 0 ? width / cameraInput.aspect : 1080;
    const height = Math.round(number(cameraInput.height ?? input.height, defaultHeight, 16, 16384));
    const snapshot = {
      schema: SCHEMA, exporterVersion: VERSION, name: label(project.name || input.name, "Stage3D Scene"),
      coordinateSystem: "BLENDER_Z_UP", snapshotTime: time,
      render: { width, height, fps: Math.round(number(input.fps ?? project.fps, 30, 1, 120)) },
      meshes: [], objects: [], materials: [], textures: [],
      camera: cameraSnapshot(cameraInput, post, project.camera || {}),
      cameraSamples: [],
      lights: buildLights(lighting, time, audioLevel),
      world: { color: linearColor(input.worldColor || lighting._matchedAmbientSky, [0.12, 0.16, 0.22]),
        strength: number(lighting.ambientIntensity, 1, 0, 100) },
      warnings: [], stats: { objects: 0, meshes: 0, vertices: 0, triangles: 0, textures: 0, textureBytes: 0 }
    };
    const meshCache = new Map(), materialCache = new Map(), textureCache = new Map();
    const getMeshData = input.getMeshData || (mesh => mesh && (mesh.sourceData || mesh.data || (mesh.verts ? mesh : null)));

    function addTexture(draw, objectName) {
      let source = draw.textureSource;
      if (source == null && typeof input.getTextureSource === "function") {
        // A tainted canvas can fail readback. Keep the geometry and explicitly
        // report a missing image rather than hide an incomplete export.
        try { source = input.getTextureSource(draw); } catch {
          warnings.add("Texture could not be read locally for " + objectName + "; its material uses a solid color.");
          return { index: null, flipV: false };
        }
      }
      if (source == null) {
        if (draw.tex) warnings.add("No local texture source was available for " + objectName + "; its material uses a solid color.");
        return { index: null, flipV: false };
      }
      let parsed;
      try { parsed = parseTexture(source); } catch (error) {
        if (error && error.name === "SecurityError") {
          warnings.add("Browser privacy restrictions prevented texture readback for " + objectName + ".");
          return { index: null, flipV: false };
        }
        throw error;
      }
      let index = textureCache.get(parsed.mime + ":" + parsed.data);
      if (index == null) {
        if (snapshot.textures.length >= LIMITS.textures ||
            snapshot.stats.textureBytes + parsed.bytes > LIMITS.totalTextureBytes) {
          throw new RangeError("Textures exceed the bounded export capacity (128 images / 64 MiB total).");
        }
        index = snapshot.textures.length;
        textureCache.set(parsed.mime + ":" + parsed.data, index);
        snapshot.textures.push({ name: objectName + " Image", mime: parsed.mime, data: parsed.data });
        snapshot.stats.textureBytes += parsed.bytes;
      }
      return { index, flipV: parsed.flipV };
    }

    function addMaterial(draw, name, textureIndex) {
      const mat = draw.mat || draw.obj?.material || {};
      const value = {
        color: linearColor(mat.color),
        metallic: number(mat.metallic, 0.3, 0, 1),
        roughness: number(mat.roughness, 0.35, 0, 1),
        clearcoat: number(mat.clearcoat, 0, 0, 1),
        clearcoatRoughness: number(mat.clearcoatRough, 0.1, 0, 1),
        emission: linearColor(mat.emissive, [0, 0, 0]),
        emissionStrength: number(mat.emissiveStrength, 0, 0, 1e4),
        opacity: number(mat.opacity ?? draw.animProps?.opacity, 1, 0, 1),
        unlit: !!draw.unlitTex, texture: textureIndex, doubleSided: !!draw.doubleSided
      };
      if (number(mat.iridescence) || number(mat.fresnelGlow) || number(mat.wireOverlay) || number(mat.pattern)) {
        warnings.add("Custom iridescence, Fresnel glow, wire overlays and procedural shader patterns are approximated with base PBR materials.");
      }
      const key = JSON.stringify(value);
      if (materialCache.has(key)) return materialCache.get(key);
      const index = snapshot.materials.length;
      snapshot.materials.push({ name: name + " Material", ...value });
      materialCache.set(key, index);
      return index;
    }

    function addMesh(draw, name, flipV) {
      const data = getMeshData(draw.mesh);
      if (!data || !data.verts || !data.indices) {
        throw new TypeError("CPU mesh data is unavailable for " + name + ". Retain sourceData in uploadMesh().");
      }
      const cacheKey = JSON.stringify([draw.deform || {}, number(draw.waveAmp), number(draw.waveSpeed, 1), flipV]);
      let variants = meshCache.get(data);
      if (!variants) meshCache.set(data, variants = new Map());
      if (variants.has(cacheKey)) return variants.get(cacheKey);
      const verts = data.verts, indices = data.indices;
      if (!Number.isSafeInteger(verts.length) || verts.length === 0 || verts.length % 8 ||
          !Number.isSafeInteger(indices.length) || indices.length === 0 || indices.length % 3) {
        throw new TypeError("Invalid triangle mesh layout for " + name + ".");
      }
      const count = verts.length / 8;
      if (snapshot.stats.vertices + count > LIMITS.vertices ||
          snapshot.stats.triangles + indices.length / 3 > LIMITS.triangles) {
        throw new RangeError("Geometry exceeds the bounded export capacity (1 million unique vertices / 2 million triangles).");
      }
      const mesh = { name: name + " Mesh", vertices: [], normals: [], uvs: [], triangles: [] };
      for (let i = 0; i < verts.length; i += 8) {
        const values = Array.from(verts.slice(i, i + 8));
        if (!values.every(v => Number.isFinite(v) && Math.abs(v) <= 1e6)) {
          throw new TypeError("Non-finite or unbounded mesh data for " + name + ".");
        }
        const v = deformVertex(values.slice(0, 3), values.slice(3, 6), draw, time, audioLevel);
        mesh.vertices.push(...v.position); mesh.normals.push(...v.normal);
        mesh.uvs.push(values[6], flipV ? 1 - values[7] : values[7]);
      }
      for (let i = 0; i < indices.length; i++) {
        const index = indices[i];
        if (!Number.isInteger(index) || index < 0 || index >= count) {
          throw new TypeError("Out-of-range triangle index for " + name + ".");
        }
        mesh.triangles.push(index);
      }
      const index = snapshot.meshes.length;
      snapshot.meshes.push(mesh); variants.set(cacheKey, index);
      snapshot.stats.vertices += count; snapshot.stats.triangles += indices.length / 3;
      return index;
    }

    function addDraw(draw, role = "object") {
      if (!draw || typeof draw !== "object") throw new TypeError("Invalid scene draw.");
      if (draw.obj?.visible === false) return;
      if (draw.kind === "particles") {
        warnings.add("GPU particle fields are omitted; mesh objects and captured room surfaces are exported.");
        return;
      }
      if (draw.kind && !["mesh", "chroma_subject"].includes(draw.kind)) {
        warnings.add("Unsupported draw type was omitted: " + label(draw.kind, "unknown") + ".");
        return;
      }
      if (snapshot.objects.length >= LIMITS.objects) throw new RangeError("The snapshot exceeds 5000 mesh objects.");
      const name = label(draw.name || draw.obj?.name || draw.obj?.type, role === "room" ? "Room Surface" : "Object");
      const texture = addTexture(draw, name);
      const mesh = addMesh(draw, name, texture.flipV);
      const material = addMaterial(draw, name, texture.index);
      snapshot.objects.push({
        name, sourceId: label(draw.obj?.id, ""), sourceType: label(draw.obj?.type, role),
        mesh, material, matrix: convertMatrix(draw.M), role,
        castShadow: draw.castShadow !== false
      });
      if (draw.kind === "chroma_subject") {
        warnings.add("Video subjects export as editable textured planes containing one local frame. Background removal matches only when the supplied texture already contains its alpha matte.");
      }
      const df = draw.deform || {};
      if (number(df.twist) || number(df.wave) || number(df.taper) || number(df.audioSpike) || number(draw.waveAmp)) {
        warnings.add("Vertex deformations are baked into editable geometry at the selected time.");
      }
    }

    const draws = input.draws || [];
    const environment = input.environmentMeshes || [];
    if (!Array.isArray(draws) || !Array.isArray(environment)) throw new TypeError("Scene draws must be arrays.");
    for (const draw of draws) addDraw(draw);
    for (const draw of environment) addDraw(draw, "room");
    if (environment.length && !input.environmentCalibrated) {
      warnings.add("Captured room geometry and source images are exported. Stage3D's lens correction, perspective calibration, color correction and screen-space shadow catcher are not baked into those images.");
    }
    if (["bloom", "anamorphic", "godRays", "vignette", "grain", "chromatic", "glitch", "edgeOutline", "scanlines", "grade", "letterbox"]
      .some(key => number(post[key]))) {
      warnings.add("Screen-space post effects and color grades are not transferred to Blender's compositor.");
    }
    if (post.dofStrength > 0 && cameraInput.apertureFstop == null && post.apertureFstop == null) {
      warnings.add("The f-stop is an editable approximation of the Stage3D blur strength; focus distance is preserved.");
    }
    if (input.cameraSamples != null) {
      if (!Array.isArray(input.cameraSamples) || input.cameraSamples.length > LIMITS.cameraSamples) {
        throw new RangeError("Camera animation supports at most 7200 samples.");
      }
      const frames = new Set();
      for (const sample of input.cameraSamples) {
        const frame = Math.round(number(sample.frame, number(sample.time, 0, 0, 86400) * snapshot.render.fps + 1, 1, 1e7));
        if (frames.has(frame)) throw new TypeError("Camera samples contain duplicate frame numbers.");
        frames.add(frame);
        snapshot.cameraSamples.push({ frame, ...cameraSnapshot(sample, sample.post || post, cameraInput) });
      }
      snapshot.cameraSamples.sort((a, b) => a.frame - b.frame);
    }
    snapshot.stats.objects = snapshot.objects.length;
    snapshot.stats.meshes = snapshot.meshes.length;
    snapshot.stats.textures = snapshot.textures.length;
    snapshot.warnings = Array.from(warnings);
    return snapshot;
  }

  const PYTHON_TEMPLATE = String.raw`# Stage3D editable Blender snapshot (Blender 4.3+).
# Open in Blender's Text Editor and choose Run Script.
# Creates a NEW scene; does not delete existing objects, save files, fetch URLs,
# install add-ons, or execute text from the imported scene.
# Images are packed in memory. Save the resulting .blend yourself if desired.
import base64
import json
import math
import bpy
from mathutils import Matrix, Vector

DATA = json.loads(base64.b64decode("__STAGE3D_JSON_BASE64__", validate=True).decode("utf-8"))
if DATA.get("schema") != "stage3d.blender.snapshot.v1":
    raise ValueError("Unsupported Stage3D snapshot format")

def triples(values):
    return [tuple(values[i:i + 3]) for i in range(0, len(values), 3)]

def matrix_from_columns(values):
    return Matrix([values[i::4] for i in range(4)])

def look_at(eye, target, up):
    location = Vector(eye)
    backward = (location - Vector(target)).normalized()
    right = Vector(up).cross(backward).normalized()
    true_up = backward.cross(right).normalized()
    result = Matrix((right, true_up, backward)).transposed().to_4x4()
    result.translation = location
    return result

scene = bpy.data.scenes.new("Stage3D - " + DATA["name"])
if bpy.context.window:
    # Select the new scene before evaluating its animated camera dependencies.
    bpy.context.window.scene = scene
scene["stage3d_snapshot_time"] = DATA["snapshotTime"]
scene["stage3d_exporter_version"] = DATA["exporterVersion"]
scene["stage3d_import_notes"] = "\n".join(DATA["warnings"])
scene.render.engine = "CYCLES"
scene.cycles.samples = 32
scene.render.resolution_x = DATA["render"]["width"]
scene.render.resolution_y = DATA["render"]["height"]
scene.render.resolution_percentage = 100
scene.render.fps = DATA["render"]["fps"]
scene.render.film_transparent = False
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1.0
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"

world = bpy.data.worlds.new("Stage3D World")
world.use_nodes = True
background = world.node_tree.nodes.get("Background")
background.inputs["Color"].default_value = (*DATA["world"]["color"], 1.0)
background.inputs["Strength"].default_value = DATA["world"]["strength"]
scene.world = world

objects_collection = bpy.data.collections.new("Stage3D Objects")
room_collection = bpy.data.collections.new("Stage3D Captured Room")
lights_collection = bpy.data.collections.new("Stage3D Lights and Camera")
for collection in (objects_collection, room_collection, lights_collection):
    scene.collection.children.link(collection)

images = []
for item in DATA["textures"]:
    raw = base64.b64decode(item["data"], validate=True)
    image = bpy.data.images.new(item["name"], width=1, height=1, alpha=True)
    image.pack(data=raw, data_len=len(raw))
    image.source = "FILE"
    # Accessing size realizes Blender's lazy packed-image decode.
    if image.size[0] < 1 or image.size[1] < 1 or not image.has_data:
        raise ValueError("Blender could not decode an embedded image")
    image.colorspace_settings.name = "sRGB"
    image.alpha_mode = "STRAIGHT"
    images.append(image)

materials = []
for item in DATA["materials"]:
    material = bpy.data.materials.new(item["name"])
    material.use_nodes = True
    material.diffuse_color = (*item["color"], item["opacity"])
    material.use_backface_culling = not item["doubleSided"]
    if hasattr(material, "surface_render_method"):
        material.surface_render_method = "DITHERED"
    nodes, links = material.node_tree.nodes, material.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*item["color"], 1.0)
    bsdf.inputs["Metallic"].default_value = item["metallic"]
    bsdf.inputs["Roughness"].default_value = item["roughness"]
    bsdf.inputs["Coat Weight"].default_value = item["clearcoat"]
    bsdf.inputs["Coat Roughness"].default_value = item["clearcoatRoughness"]
    bsdf.inputs["Alpha"].default_value = item["opacity"]
    bsdf.inputs["Emission Color"].default_value = (*item["emission"], 1.0)
    bsdf.inputs["Emission Strength"].default_value = item["emissionStrength"]
    texture = None
    if item["texture"] is not None:
        texture = nodes.new("ShaderNodeTexImage")
        texture.image = images[item["texture"]]
        texture.interpolation = "Linear"
        texture.extension = "EXTEND"
        texture.location = (-500, 200)
        links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])
        alpha = nodes.new("ShaderNodeMath")
        alpha.operation = "MULTIPLY"
        alpha.inputs[1].default_value = item["opacity"]
        links.new(texture.outputs["Alpha"], alpha.inputs[0])
        links.new(alpha.outputs[0], bsdf.inputs["Alpha"])
    if item["unlit"]:
        # Pure emission plus alpha retains title/screen imagery without relighting.
        output = nodes.get("Material Output")
        emission = nodes.new("ShaderNodeEmission")
        emission.inputs["Color"].default_value = (*item["color"], 1.0)
        emission.inputs["Strength"].default_value = 1.0
        transparent = nodes.new("ShaderNodeBsdfTransparent")
        mix = nodes.new("ShaderNodeMixShader")
        mix.inputs[0].default_value = item["opacity"]
        links.new(transparent.outputs[0], mix.inputs[1])
        links.new(emission.outputs[0], mix.inputs[2])
        if texture:
            links.new(texture.outputs["Color"], emission.inputs["Color"])
            links.new(alpha.outputs[0], mix.inputs[0])
        links.new(mix.outputs[0], output.inputs["Surface"])
    materials.append(material)

meshes = []
for item in DATA["meshes"]:
    mesh = bpy.data.meshes.new(item["name"])
    mesh.from_pydata(triples(item["vertices"]), [], triples(item["triangles"]))
    mesh.update()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    uv_layer = mesh.uv_layers.new(name="Stage3D UV")
    for loop in mesh.loops:
        index = loop.vertex_index * 2
        uv_layer.data[loop.index].uv = item["uvs"][index:index + 2]
    mesh.normals_split_custom_set_from_vertices(triples(item["normals"]))
    # A material slot exists on shared geometry; the object overrides that slot
    # so differently colored clones retain independent editable materials.
    if materials:
        mesh.materials.append(materials[0])
    meshes.append(mesh)

created_objects = []
for item in DATA["objects"]:
    obj = bpy.data.objects.new(item["name"], meshes[item["mesh"]])
    (room_collection if item["role"] == "room" else objects_collection).objects.link(obj)
    obj.matrix_world = matrix_from_columns(item["matrix"])
    obj["stage3d_source_id"] = item["sourceId"]
    obj["stage3d_source_type"] = item["sourceType"]
    obj["stage3d_snapshot_time"] = DATA["snapshotTime"]
    if obj.material_slots:
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = materials[item["material"]]
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = item["castShadow"]
    created_objects.append(obj)

camera_data = bpy.data.cameras.new("Stage3D Camera")
camera = bpy.data.objects.new("Stage3D Camera", camera_data)
lights_collection.objects.link(camera)
scene.camera = camera
camera_data.type = "PERSP"
camera_data.sensor_fit = "VERTICAL"
camera_data.sensor_height = 24.0
camera.rotation_mode = "QUATERNION"

def apply_camera(item, frame=None):
    camera.matrix_world = look_at(item["eye"], item["target"], item["up"])
    camera_data.lens = camera_data.sensor_height / (2.0 * math.tan(math.radians(item["fov"]) / 2.0))
    camera_data.clip_start = item["near"]
    camera_data.clip_end = max(item["far"], item["near"] + 0.01)
    camera_data.dof.use_dof = item["dof"]["enabled"]
    camera_data.dof.focus_distance = item["dof"]["focusDistance"]
    camera_data.dof.aperture_fstop = item["dof"]["apertureFstop"]
    if frame is not None:
        camera.keyframe_insert(data_path="location", frame=frame)
        camera.keyframe_insert(data_path="rotation_quaternion", frame=frame)
        camera_data.keyframe_insert(data_path="lens", frame=frame)
        camera_data.dof.keyframe_insert(data_path="focus_distance", frame=frame)
        camera_data.dof.keyframe_insert(data_path="aperture_fstop", frame=frame)

apply_camera(DATA["camera"])
for item in DATA["cameraSamples"]:
    apply_camera(item, item["frame"])
if DATA["cameraSamples"]:
    scene.frame_start = DATA["cameraSamples"][0]["frame"]
    scene.frame_end = DATA["cameraSamples"][-1]["frame"]
    # Linear baked samples avoid Bezier overshoot between recorded camera poses.
    for animated in (camera, camera_data):
        if animated.animation_data and animated.animation_data.action:
            action = animated.animation_data.action
            if hasattr(action, "fcurves"):
                curves = action.fcurves
            else:
                # Blender's layered-action API (newer versions).
                curves = [curve for layer in action.layers for strip in layer.strips
                    for bag in getattr(strip, "channelbags", ()) for curve in bag.fcurves]
            for curve in curves:
                for point in curve.keyframe_points:
                    point.interpolation = "LINEAR"
    scene.frame_set(scene.frame_start)
else:
    scene.frame_set(1)

for item in DATA["lights"]:
    light_data = bpy.data.lights.new(item["name"], type=item["type"])
    light_data.color = item["color"]
    light_data.energy = item["energy"]
    light = bpy.data.objects.new(item["name"], light_data)
    lights_collection.objects.link(light)
    if item["type"] == "SUN":
        direction = Vector(item["direction"])
        # SUN rays travel along local -Z; the source lies in +direction.
        light.rotation_euler = direction.to_track_quat("Z", "Y").to_euler()
        light.location = direction * 10.0
        light_data.angle = item["angle"]
    else:
        light.location = item["position"]
        light_data.shadow_soft_size = item["radius"]

notes = bpy.data.texts.new("Stage3D Import Notes")
notes.write("Stage3D editable snapshot\n\n" + "\n".join(DATA["warnings"]) +
    "\n\nImages are packed. Choose File > Save As to save this scene as a .blend.\n" +
    "Existing scenes and objects were retained. No network access or external file paths were used.\n")
if bpy.context.window:
    bpy.context.window.scene = scene
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
scene["stage3d_import_complete"] = True
print("STAGE3D_IMPORT_OK " + json.dumps({"objects": len(created_objects),
    "meshes": len(meshes), "textures": len(images), "scene": scene.name}))
`;

  function createPython(input = {}) {
    const snapshot = buildSnapshot(input);
    const json = JSON.stringify(snapshot);
    const jsonBytes = new TextEncoder().encode(json).length;
    if (jsonBytes > LIMITS.jsonBytes) throw new RangeError("The export exceeds the 128 MiB snapshot limit.");
    const script = PYTHON_TEMPLATE.replace("__STAGE3D_JSON_BASE64__", utf8Base64(json));
    const safeName = snapshot.name.replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "stage3d_scene";
    return { script, snapshot, warnings: snapshot.warnings.slice(),
      stats: { ...snapshot.stats, jsonBytes }, filename: safeName + "_blender.py" };
  }

  function downloadPython(resultOrInput, filename) {
    const result = resultOrInput && typeof resultOrInput.script === "string" && resultOrInput.snapshot?.schema === SCHEMA
      ? resultOrInput : createPython(resultOrInput);
    if (!root.document || !root.URL?.createObjectURL) throw new Error("Downloads require a browser.");
    const blob = new Blob([result.script], { type: "text/x-python;charset=utf-8" });
    const url = root.URL.createObjectURL(blob);
    const link = root.document.createElement("a");
    try {
      link.href = url;
      link.download = label(filename, result.filename).replace(/[\\/]/g, "_");
      link.style.display = "none";
      root.document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();
      root.setTimeout(() => root.URL.revokeObjectURL(url), 1000);
    }
    return result;
  }

  root.Stage3DBlender = Object.freeze({ VERSION, SCHEMA, LIMITS, buildSnapshot, createPython, downloadPython });
})(globalThis);
