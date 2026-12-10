# Editable Blender export

The proposed Stage3D build can download the selected frame as a Blender Python importer. It transfers actual rendered mesh buffers and transforms, rather than replacing objects with generic boxes. Running the downloaded script creates a new Blender scene with editable geometry, materials, packed images, camera, depth of field and lights. Existing Blender scenes and objects are retained.

This work was developed and tested in the isolated proposal checkout. It does not deploy a Worker, publish the site, push to GitHub, call an AI provider, or upload scene images.

## Use

1. Build or load a Stage3D scene, then choose the frame and camera view to export.
2. In **Video Set Studio → Continue in Blender**, choose **Export Blender Scene (.py)**.
3. In Blender, open the downloaded file in the Text Editor in the Scripting workspace and choose **Run Script**.
4. The new scene becomes active. Review the **Stage3D Import Notes** text block for any omitted or approximated features.
5. Save the resulting scene as a normal `.blend` file when ready. The script does not automatically save or overwrite files.

The studio button exports one evaluated frame. It requires the existing WebGL2 scene to be available. If WebGL2, the exporter module or a required CPU mesh is unavailable, the button reports the problem without downloading an incomplete script. A scene with no mesh surfaces can still export its camera and lights; the status explicitly says that zero mesh objects were exported.

## What transfers

| Stage3D feature | Blender representation |
| --- | --- |
| Primitives, imported OBJ geometry and captured props | Actual triangle meshes with vertex normals and UV coordinates |
| Phone, laptop, tablet and monitor assemblies | Individual editable component meshes with their evaluated transforms |
| Cloners and repeated objects | Shared mesh data with independent object transforms and material assignments |
| Terrain waves, twist, taper and audio deformation | Vertex positions and normals baked at the selected time |
| Audio bars | The evaluated bar geometry and materials at the selected time |
| Title cards and device screens | Editable mesh surfaces with packed local raster images |
| Captured room walls and floor | The actual room meshes, source images, scale, yaw and vertical offset |
| Default studio floor | An editable PBR floor, included only when the renderer displays it |
| Base color, metallic, roughness, clearcoat, emission and opacity | Native editable material nodes |
| Orbit, timeline or walk camera | Evaluated position, viewing direction, up vector and vertical field of view |
| Portrait canvas framing | The renderer's effective portrait FOV and output dimensions |
| Focus / autofocus | Evaluated selected-object focus distance or the selected manual distance |
| Depth of field | Native Blender DOF, with an approximate f-stop derived from blur strength unless an explicit f-stop is supplied |
| Key, rim, fill, accent and ambient lighting | Editable Blender lights and world illumination |

Stage3D uses Y as its vertical axis. The exporter consistently converts geometry, normals, transforms, camera and lights to Blender's Z-up coordinates. Mesh conversion and transform conversion occur together, so nonuniform scale and rotation preserve the same world geometry.

Counts in the UI refer to exported **mesh objects**, including room surfaces, floor, clones and device components. They can exceed the number of entries in Stage3D's object list. Identical mesh buffers and image bytes are shared rather than repeated. Editing shared mesh data in Blender affects its copies; make the mesh single-user if a copy needs independent geometry.

## Privacy and scope

The **studio integration excludes live webcam and video-subject planes and their generated contact shadows before texture readback**. It does not export a blank presenter plane or recover a live camera frame from the GPU.

Explicitly captured room images, captured prop images, title cards and device-screen images are included. A stored room photo can originate from a camera; it remains an intentionally selected scene asset. This is separate from exporting the live presenter feed.

The exporter accepts local canvases and embedded PNG/JPEG data URLs. It rejects network URLs, file paths, SVG, malformed image data and excessive image dimensions. It never fetches an image. The studio wrapper has no provider call, credential lookup or camera-permission request.

The exported payload contains a whitelist of scene data. It does not serialize the original project object, API keys, prompts, provider settings, browser storage or unrelated fields. Names and all other user-provided text are serialized into UTF-8 JSON and base64; none is inserted as executable Python. The fixed importer parses JSON and assigns values to Blender data. Packed image bytes are decoded in memory, without temporary image files or external image paths.

The Python file contains the chosen scene images and geometry, so the file itself is a portable copy of those selected assets.

## Material and animation limits

This is an editable scene transfer, not a promise of an identical rendered frame.

- Captured room images retain the lighting photographed into them. Their materials use emission so the source appearance remains visible; changing Blender lights does not turn those photographs into fully relightable surfaces.
- Room lens correction, perspective calibration, source-image color corrections and the screen-space shadow catcher are not baked into the exported images.
- Floor grids, radial patterns and screen-space planar reflections become a conventional PBR floor.
- Custom iridescence, Fresnel glow, wire overlays, procedural material patterns, environment-map reflections and Stage3D post effects are not reconstructed as equivalent Blender shaders.
- Light intensity in Stage3D's renderer is not photometric power. Blender light energy is an editable approximation.
- Native lens blur differs from Stage3D's screen-space blur. Focus distance is preserved. Without an explicit aperture value, the exporter uses an editable starting point of `8 / (1 + 8 × dofStrength)`, bounded to a practical f-stop range.
- Object motion, procedural motion, audio playback, footage playback and GPU particle fields are not transferred as animation. Deformed meshes and audio bars are frozen at the exported time.
- Title lettering is a packed image, not native editable Blender text.

The module also supports optional developer-supplied camera samples. Those samples become location, quaternion, lens and DOF keyframes with linear interpolation. The current studio export button does **not** collect or export an animated camera sequence; it exports the chosen frame.

Limitations are included in the generated script's scene metadata and its **Stage3D Import Notes** text block, as well as the studio's export status.

## Integration API

The browser script installs `globalThis.Stage3DBlender` without an external dependency.

```js
const result = Stage3DBlender.createPython({
  project,
  time: currentTime,
  audioLevel,
  draws,
  environmentMeshes,
  camera: {
    eye, target, up, fov, width, height, focusDistance
  },
  lighting,
  post,
  worldColor,
  warnings,
  getMeshData: mesh => mesh.sourceData,
  getTextureSource: draw => localCanvasOrPngDataUrl
});

// Call only from an explicit export action.
Stage3DBlender.downloadPython(result);
```

`createPython` returns `{ script, snapshot, warnings, stats, filename }`. `buildSnapshot` exposes the validated scene snapshot separately. Calling either function does not initiate a download.

Mesh buffers use Stage3D's interleaved layout: position XYZ, normal XYZ, UV. Transforms are column-major 4×4 affine matrices. FOV is vertical, in degrees. The wrapper uses evaluated camera/lighting/post values and the actual draw list, with live subject layers filtered out. `uploadMesh` retains `sourceData` and the local screen/title texture cache retains its source canvas so the exporter does not read GPU memory.

The bridge accepts a texture wrapper `{ dataUrl, flipV }` when an integration needs an explicit UV inversion. Ordinary Stage3D canvases retain their existing UV convention.

### Resource bounds

| Resource | Limit |
| --- | ---: |
| Exported mesh objects | 5,000 |
| Unique vertices | 1,000,000 |
| Unique triangles | 2,000,000 |
| Packed images | 128 |
| Encoded image bytes per image | 16 MiB |
| Total encoded image bytes | 64 MiB |
| Image dimensions | 16,384 per side and 64 megapixels total |
| Serialized JSON payload | 128 MiB |
| Optional camera samples | 7,200 |

Base64 adds approximately one third to the JSON payload size, and browser/Blender working memory exceeds the file size. Large scenes can take time to serialize and import. Invalid geometry or capacity overflow prevents script generation; a texture blocked by browser readback restrictions is omitted with an explicit warning while its editable geometry remains.

## Verified results

Verified on **2026-12-10** using **Node.js v24.22.3** and **Blender 4.3.2** in the isolated checkout:

```text
node --check stage3d-blender-export.js
PASS

node --test tests/blender-export.test.mjs tests/blender-integration.test.mjs
tests 23
pass 23
fail 0
skipped 0
```

The 15 bridge tests cover actual mesh buffers, coordinate and affine transform conversion, clone material independence, deformation, camera/DOF, invalid geometry, capacity rejection, credential omission, scene-text injection, permitted image formats, decoded image dimension bounds, missing images, room UV orientation, unsupported effects, optional camera samples and explicit download behavior.

One of those 15 tests runs the generated Python in **real background Blender**, using `--factory-startup --python-exit-code 1 --python`. Its **26 native assertions** verify:

- Existing scene and sentinel object survive.
- The importer creates three editable objects with correct topology, UV data, custom normals, shared mesh data and independent materials.
- The embedded PNG is packed, decoded at the correct dimensions and has the expected pixel values.
- Camera position, vertical FOV and actual projection matrix agree with the exported values.
- Native DOF focus distance and aperture are set.
- Camera keyframes evaluate correctly at two frames.
- Room and lighting collections contain the expected objects.

The other eight tests extract and execute the **real `exportSceneToBlender` function from `index.html` with the real bridge**, mocking only renderer/browser services and image sources. They verify floor/room/chroma visibility, contact-shadow exclusion, no webcam-image readback, local prop/title images, walk-camera framing, autofocus, ambient-light blending, truthful counts, empty-set reporting and graceful missing-WebGL/module/mesh behavior. Network access, provider calls, camera activation and credential lookup are forbidden by the test harness.

The native test caught two real integration details during development: Blender lazily decodes packed image bytes, and a new scene must be selected before evaluating its animated camera dependencies. Both are fixed and covered by the passing run.

If Blender is absent, the native smoke test is explicitly skipped; the report must then distinguish mocked checks from native verification. To intentionally run only JavaScript checks on another environment:

```sh
STAGE3D_SKIP_BLENDER_SMOKE=1 node --test tests/blender-export.test.mjs tests/blender-integration.test.mjs
```

Only Blender 4.3.2 was executed in this environment. The importer includes a compatibility branch for newer layered-action APIs, but no later Blender version was run. These tests verify scene construction and native camera/image behavior; they do not assert pixel equality between the two renderers.

## Official API references

The implementation was checked against Blender's official API reference and then exercised against the installed Blender runtime:

- [Mesh](https://docs.blender.org/api/4.3/bpy.types.Mesh.html): `from_pydata`, UV loops and `normals_split_custom_set_from_vertices`.
- [Image](https://docs.blender.org/api/4.3/bpy.types.Image.html): `pack(data=..., data_len=...)` embeds encoded image bytes.
- [Camera](https://docs.blender.org/api/4.3/bpy.types.Camera.html): sensor fit, lens, sensor height and camera field of view.
- [CameraDOFSettings](https://docs.blender.org/api/4.3/bpy.types.CameraDOFSettings.html): focus distance, DOF enablement and aperture f-stop.
- [ActionKeyframeStrip](https://docs.blender.org/api/5.1/bpy.types.ActionKeyframeStrip.html): newer action channel bags used by the compatibility branch.

These references substantiate the API surface. Coordinate conversion, shader baking, privacy filtering, projection matching and successful scene preservation are established by the local implementation and tests above.
