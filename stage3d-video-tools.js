/* Stage3D video-set data validation and local optics. No network or storage. */
(function (root) {
  'use strict';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  function bad(name) { throw new Error(`Invalid studio ${name}`); }
  function number(v, lo, hi, name) {
    if (typeof v !== 'number' || !Number.isFinite(v)) bad(name);
    return clamp(v, lo, hi);
  }
  function text(v, max, name) {
    if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) bad(name);
    return v.trim();
  }
  function vector(v, lo, hi, name, length = 3) {
    if (!Array.isArray(v) || v.length !== length) bad(name);
    return v.map(x => number(x, lo, hi, name));
  }
  function color(v) {
    if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) bad('color');
    return v.toLowerCase();
  }
  function choice(v, values, name) {
    if (!values.includes(v)) bad(name);
    return v;
  }
  function list(v, max, name) {
    if (!Array.isArray(v) || v.length > max) bad(name);
    return v;
  }
  function numericFields(input, fields, colors = []) {
    if (!record(input)) bad('settings');
    const result = {};
    for (const [k, [lo, hi]] of Object.entries(fields)) if (own(input, k)) result[k] = number(input[k], lo, hi, k);
    for (const k of colors) if (own(input, k)) result[k] = color(input[k]);
    return result;
  }

  function normalizeCameraCalibration(input = {}) {
    const out = numericFields(input, {
      fov: [18, 90], yaw: [-180, 180], pitch: [-80, 80], roll: [-45, 45], dist: [0.5, 50],
      focusDist: [0.2, 50], focusRange: [0.1, 20], dofStrength: [0, 1]
    });
    if (own(input, 'target')) out.target = vector(input.target, -50, 50, 'camera target');
    return out;
  }

  function normalizeArchitecturePlan(raw) {
    if (!record(raw)) bad('architecture');
    const out = {
      setName: own(raw, 'setName') ? text(raw.setName, 100, 'set name') : 'Reconstructed room',
      width: own(raw, 'width') ? number(raw.width, 6, 20, 'width') : 11.4,
      height: own(raw, 'height') ? number(raw.height, 3.5, 12, 'height') : 6.4,
      depth: own(raw, 'depth') ? number(raw.depth, 6, 20, 'depth') : 11,
      objects: []
    };
    if (own(raw, 'horizonY')) out.horizonY = number(raw.horizonY, 0.25, 0.75, 'horizon');
    if (own(raw, 'floorSplit')) out.floorSplit = number(raw.floorSplit, 0.52, 0.88, 'floor');
    if (own(raw, 'corners')) {
      if (!record(raw.corners)) bad('corners');
      const c = {};
      for (const k of ['tl', 'tr', 'br', 'bl']) c[k] = vector(raw.corners[k], 0.04, 0.96, 'corners', 2);
      if (c.tr[0] - c.tl[0] < 0.08 || c.br[0] - c.bl[0] < 0.08 || c.bl[1] - c.tl[1] < 0.08 || c.br[1] - c.tr[1] < 0.08) bad('crossed room corners');
      out.corners = c;
    }
    if (own(raw, 'objects')) out.objects = list(raw.objects, 12, 'room objects').map(item => {
      if (!record(item)) bad('room object');
      const b = ['u0', 'v0', 'u1', 'v1'].map(k => number(item[k], 0.02, 0.98, 'object bounds'));
      if (b[2] - b[0] < 0.025 || b[3] - b[1] < 0.025) bad('empty object bounds');
      return { name: text(item.name || 'Room object', 100, 'object name'), u0: b[0], v0: b[1], u1: b[2], v1: b[3],
        shape: choice(item.shape || 'box_3d', ['box_3d', 'cylinder_3d', 'extruded_3d', 'dome_3d'], 'object shape'),
        depth: own(item, 'depth') ? number(item.depth, 0.1, 1.6, 'object depth') : 0.4 };
    });
    if (own(raw, 'lighting')) out.lighting = numericFields(raw.lighting, {
      keyAzimuth: [-180, 180], keyElevation: [12, 80], keyIntensity: [0, 4.5], rimIntensity: [0, 4],
      fillIntensity: [0, 3], ambientIntensity: [0, 2], shadowSoftness: [0.2, 4]
    }, ['keyColor', 'rimColor', 'fillColor']);
    if (own(raw, 'camera')) out.camera = normalizeCameraCalibration(raw.camera);
    if (own(raw, 'notes')) out.notes = text(raw.notes, 600, 'notes');
    return out;
  }

  function resolveObject(objects, selector, selectedId = null) {
    const needle = text(selector, 100, 'object selector').toLowerCase();
    if (['selected', 'selected object', 'this object', 'it'].includes(needle)) {
      const selected = objects.find(o => o.id === selectedId);
      if (!selected) bad('selected object');
      return selected;
    }
    const byId = objects.find(o => String(o.id).toLowerCase() === needle);
    if (byId) return byId;
    const eligible = objects.filter(o => o.type !== 'video_subject');
    const exact = eligible.filter(o => String(o.name).toLowerCase() === needle);
    const matches = exact.length ? exact : eligible.filter(o => String(o.name).toLowerCase().includes(needle));
    if (matches.length !== 1) bad(matches.length ? 'ambiguous object selector' : 'missing object selector');
    return matches[0];
  }

  function requestsCameraActivation(prompt) {
    if (typeof prompt !== 'string') return false;
    let p = prompt.trim().toLowerCase().replace(/[’‘]/g, "'");
    if (/\b(?:don't|do not|never|without|avoid|disable|stop|turn off)\b/.test(p)) return false;
    if (/^(?:please\s+)?(?:how|why|what|when|where|whether|explain|describe|tell me|show me how|should (?:i|we)|can (?:i|we)|could (?:i|we))\b/.test(p)) return false;
    p = p.replace(/^(?:(?:can|could|would) you\s+(?:please\s+)?|i want (?:you )?to\s+|please\s+)/, '');
    const command = /(?:^|[.;!?]\s*|\band\s+|\bthen\s+)(?:please\s+)?(?:(?:put|place|insert)\s+me\s+(?:in|into|on)\b|(?:start|enable|activate|use|open|turn on)\s+(?:(?:my|the|a|live|real|virtual)\s+){0,3}(?:webcam|camera|virtual\s+cam)\b)/;
    return command.test(p);
  }

  function normalizeDirectorPlan(raw, objects = [], userPrompt = '', selectedId = null) {
    if (!record(raw)) bad('director plan');
    const out = {};
    if (own(raw, 'summary')) out.summary = text(raw.summary, 500, 'summary');
    if (own(raw, 'spaciousness')) out.spaciousness = number(raw.spaciousness, 0.8, 2.2, 'spaciousness');
    if (own(raw, 'wallArtStyle')) out.wallArtStyle = choice(raw.wallArtStyle, ['bauhaus', 'ocean', 'tokyo', 'botanical', 'mono', 'gold'], 'art style');
    if (own(raw, 'customWallArtPrompt')) out.customWallArtPrompt = text(raw.customWallArtPrompt, 1500, 'art prompt');
    if (own(raw, 'lightingMood')) out.lightingMood = choice(raw.lightingMood, ['sunset', 'night', 'daylight', 'neon', 'gallery', 'dramatic'], 'light mood');
    if (own(raw, 'envGrading')) out.envGrading = numericFields(raw.envGrading, { exposure: [0.5, 1.9], temp: [-0.5, 0.5], contrast: [0.7, 1.5], saturation: [0.4, 1.8] });
    if (own(raw, 'stageLights')) out.stageLights = numericFields(raw.stageLights, { keyIntensity: [0.8, 3.8], rimIntensity: [0.5, 3.2] }, ['keyColor', 'rimColor']);
    if (own(raw, 'camera')) out.camera = normalizeCameraCalibration(raw.camera);
    if (own(raw, 'addFurniture')) out.addFurniture = list(raw.addFurniture, 4, 'furniture count').map(v => choice(v, ['plant', 'lamp', 'sofa', 'bookshelf', 'table', 'neon'], 'furniture'));
    if (own(raw, 'addProps')) out.addProps = list(raw.addProps, 4, 'prop count').map(pr => {
      if (!record(pr)) bad('prop');
      return { name: text(pr.name || 'Studio prop', 100, 'prop name'),
        shape: choice(pr.shape, ['box', 'sphere', 'cone', 'cylinder', 'torus'], 'prop shape'),
        pos: own(pr, 'pos') ? vector(pr.pos, -8, 8, 'prop position') : [0, 0, -1.5],
        scale: own(pr, 'scale') ? vector(pr.scale, 0.15, 4, 'prop scale') : [0.8, 0.8, 0.8],
        color: own(pr, 'color') ? color(pr.color) : '#64748b', emissive: own(pr, 'emissive') ? color(pr.emissive) : '#000000',
        emissiveStrength: own(pr, 'emissiveStrength') ? number(pr.emissiveStrength, 0, 2.5, 'emission') : 0 };
    });
    let count = (out.addFurniture?.length || 0) + (out.addProps?.length || 0);
    for (const kind of ['moveObjects', 'scaleObjects', 'recolorObjects', 'removeObjects']) {
      if (!own(raw, kind)) continue;
      out[kind] = list(raw[kind], 8, 'edit count').map(item => {
        const selector = kind === 'removeObjects' ? item : (item?.objectId || item?.matchName);
        const obj = resolveObject(objects, selector, selectedId);
        if (obj.type === 'video_subject') bad('presenter edit');
        if (kind === 'removeObjects') return obj.id;
        const edit = { objectId: obj.id };
        if (kind === 'moveObjects') edit.deltaPos = vector(item.deltaPos, -4, 4, 'movement');
        if (kind === 'scaleObjects') edit.factor = number(item.factor, 0.4, 2.5, 'scale factor');
        if (kind === 'recolorObjects') edit.color = color(item.color);
        return edit;
      });
      count += out[kind].length;
    }
    if (count > 16) bad('total edit count');
    // AI output never authorizes acquisition of a camera. These flags only follow explicit user words.
    const cameraRequested = requestsCameraActivation(userPrompt);
    for (const key of ['enterWalkMode', 'enableVirtualCam', 'putMeInSet', 'matchWebcamLights', 'runVisionMatch']) {
      if (!own(raw, key)) continue;
      if (typeof raw[key] !== 'boolean') bad(key);
      out[key] = raw[key] && (!['enableVirtualCam', 'putMeInSet'].includes(key) || cameraRequested);
    }
    return out;
  }

  function applyObjectEdits(objects, plan) {
    const removed = new Set(plan.removeObjects || []);
    const result = objects.map(obj => ({ ...obj, pos: [...(obj.pos || [0, 0, 0])], scale: [...(obj.scale || [1, 1, 1])], material: { ...obj.material } }));
    for (const edit of plan.moveObjects || []) {
      const obj = result.find(o => o.id === edit.objectId);
      if (obj) obj.pos = obj.pos.map((v, i) => number(v + edit.deltaPos[i], -50, 50, 'position'));
    }
    for (const edit of plan.scaleObjects || []) {
      const obj = result.find(o => o.id === edit.objectId);
      if (obj) obj.scale = obj.scale.map(v => number(v * edit.factor, 0.05, 12, 'scale'));
    }
    for (const edit of plan.recolorObjects || []) {
      const obj = result.find(o => o.id === edit.objectId);
      if (obj) obj.material.color = edit.color;
    }
    return result.filter(o => o.type === 'video_subject' || !removed.has(o.id));
  }

  function localObjectIntent(prompt, objects, selectedId) {
    const p = String(prompt).trim().replace(/^please\s+/i, '').replace(/[.!?]+$/, '');
    const match = p.match(/^(remove|delete|move|shift|scale|rotate)\s+(?:the\s+)?(.+)$/i);
    if (!match || /background/i.test(match[2])) return null;
    const kind = match[1].toLowerCase();
    let selector = match[2], value;
    if (['move', 'shift'].includes(kind)) {
      const dir = selector.match(/^(.+?)\s+(?:to the\s+)?(left|right|up|down|forward|back(?:ward)?)$/i);
      if (!dir) return { error: 'Use “move [object name] left/right/up/down/forward/back”.' };
      selector = dir[1]; value = { left: [-0.75, 0, 0], right: [0.75, 0, 0], up: [0, 0.5, 0], down: [0, -0.5, 0], forward: [0, 0, 0.75], back: [0, 0, -0.75], backward: [0, 0, -0.75] }[dir[2].toLowerCase()];
    } else if (kind === 'scale' || kind === 'rotate') {
      const n = selector.match(/^(.+?)\s+(?:by\s+)?(-?\d+(?:\.\d+)?)\s*(?:x|degrees|°)?$/i);
      if (!n) return { error: kind === 'scale' ? 'Use “scale [object name] 1.2”.' : 'Use “rotate [object name] 30 degrees”.' };
      selector = n[1]; value = Number(n[2]);
    }
    try {
      const obj = resolveObject(objects, selector, selectedId);
      if (obj.type === 'video_subject') return { error: 'Use the presenter controls to edit the camera layer.' };
      return { kind, objectId: obj.id, value };
    } catch (_) { return { error: 'Choose one object or use its unique name, then try again.' }; }
  }

  function verticalFov(focalLength, aspect = 16 / 9, sensorWidth = 36) {
    if (![focalLength, aspect, sensorWidth].every(v => Number.isFinite(v) && v > 0)) bad('lens');
    return clamp(2 * Math.atan(sensorWidth / aspect / (2 * focalLength)) * 180 / Math.PI, 18, 90);
  }

  function imageSharpness(image, excludePresenter = true) {
    const { data, width, height } = image || {};
    if (!data || !Number.isInteger(width) || !Number.isInteger(height) || width < 4 || height < 4 || data.length !== width * height * 4) return null;
    const lum = i => (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
    let sum = 0, n = 0;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      if (excludePresenter && x / width > 0.32 && x / width < 0.68 && y / height > 0.12) continue;
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const v = lum(i - 4) + lum(i + 4) + lum(i - width * 4) + lum(i + width * 4) - 4 * lum(i);
      sum += v * v; n++;
    }
    return n ? Math.sqrt(sum / n) : null;
  }

  function boundWalkPosition(pos, stage, floorY = -1.05) {
    const values = vector(pos, -1000, 1000, 'walk position');
    const scale = Number.isFinite(stage.scale) ? clamp(stage.scale, 0.1, 10) : 1;
    const W = (stage.width || 11.4) * scale, D = (stage.depth || 11) * scale, H = (stage.height || 6.4) * scale;
    const yaw = (stage.yaw || 0) * Math.PI / 180, co = Math.cos(yaw), si = Math.sin(yaw);
    let x = values[0] * co - values[2] * si, z = values[0] * si + values[2] * co;
    x = clamp(x, -W / 2 + 0.22, W / 2 - 0.22);
    z = clamp(z, -D * 0.58 + 0.22, D * 0.42 - 0.22);
    return [x * co + z * si, clamp(values[1], floorY + (stage.yOffset || 0) + 0.4, floorY + (stage.yOffset || 0) + H - 0.2), -x * si + z * co];
  }

  root.Stage3DVideoTools = Object.freeze({ normalizeCameraCalibration, normalizeArchitecturePlan, normalizeDirectorPlan, requestsCameraActivation,
    resolveObject, applyObjectEdits, localObjectIntent, verticalFov, imageSharpness, boundWalkPosition });
})(typeof globalThis !== 'undefined' ? globalThis : this);
