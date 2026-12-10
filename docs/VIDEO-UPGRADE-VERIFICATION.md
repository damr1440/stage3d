# Video workflow upgrade — verification

Verified: 2026-12-10. Base revision: `5560b769d0bd57b4e9040eabd3206d3c01b08ddb`.

## Full regression result

**358 tests passed; 0 failed, 0 skipped, 0 cancelled.**

The initial 355-test release passed `npm test`. Live control review then identified one missing-renderer edge case; the fix adds three scene-preservation regressions. The final 358-test suite passed with an explicit TAP reporter so its raw output is machine-readable:

```sh
node --test --test-reporter=tap tests/*.test.mjs
```

Evidence:

- [Raw TAP output](video-upgrade-tests.tap)
- [Machine-readable result and unchanged-backend hashes](video-upgrade-test-results.json)
- [Native Blender verification](blender-verification.json)

Runtime: Node.js `v24.22.3`. Native scene import: Blender `4.3.2`. No provider credentials or live provider requests were used in these regression runs.

| Coverage | Tests | What was exercised |
| --- | ---: | --- |
| Existing Worker, transport, deployment, end-to-end and studio suites | 149 | Existing quota/privacy/fallback behavior; real local optimizer replaces an older whole-object mock in the studio harness |
| Frame ingestion | 22 | Video bounds, metadata/seek deadlines, cleanup, aspect-preserving resize, reference provenance and stale-result rejection |
| Refinement | 30 | Real local/Gemini orchestration, measured versus unavailable scores, best-state retention, cancellation, preserving edited objects and no bootstrap when rendering is unavailable |
| Director and calibration | 47 | Real command handling, schema application, unique object selection, rollback, explicit camera intent, reference camera and local blur selection |
| Local and one-shot lighting | 47 | Real source selection/probing, canonical camera/footage fields, deduplication, stale frames, bounded smoothing, provider-failure fallback and no implicit camera activation |
| Import wizard | 13 | Actual photo/camera/file handlers, one/two/duplicate photos, MIME/size/dimension limits, cleanup and competing-import races |
| Recording | 6 | Actual recorder method, unsupported codecs, blocked canvas capture, constructor/start/runtime failure and ownership-aware cleanup |
| Shared validation/math | 21 | Camera/architecture schemas, object edits, malformed plans, lens math, sharpness estimates and transformed room bounds |
| Blender bridge and real studio export wrapper | 23 | Mesh data, coordinate conversion, materials, textures, privacy filtering, effective camera/light state, export limits and native Blender import |
| **Total** | **358** | **All passed** |

`npm run check` passed for the Worker, transport and both new browser modules. The complete inline application script parsed successfully with `vm.Script`. `git diff --check` passed.

## Native Blender evidence

The Blender suite runs the generated Python in real background Blender, using `--factory-startup --python-exit-code 1 --python`. Its **26 native assertions** check imported topology, UVs/custom normals, shared mesh data with independent materials, packed image dimensions and actual pixels, camera pose/FOV/projection, native DOF, camera samples at two frames, lights and preservation of existing scenes/objects.

This is a native scene-construction test, not a pixel-equivalence test between renderers. Only Blender 4.3.2 was executed. The current studio export button exports the current frame; the lower-level optional camera-sample API is tested separately.

## Bugs reproduced and corrected

- A previous optimizer could report a successful-looking score without measuring a render. Unavailable results now have null scores and an explicit unmeasured status.
- Refinement could rebuild the set or race its own asynchronous local comparisons. Refinement now preserves existing objects, awaits passes and retains the best measured state.
- Source changes could allow stale video/photo/refinement results to replace newer work. Import sequence and reference revision checks now reject stale results.
- Camera and uploaded-footage code referenced nonexistent fields, and unavailable footage could silently become demo pixels. Both continuous and one-shot analysis now use the selected canonical source and label explicit demo input.
- Broad camera keywords could initiate hardware capture from informational or negated text. Camera activation now requires an explicit action; invalid plans cannot create a room as a side effect.
- Director errors could leave partial edits or changed walk/camera state. Validation precedes mutation and failures restore relevant project/runtime state.
- Recording failures could leak temporary tracks or stop shared audio unexpectedly. Cleanup is scoped to recording-owned resources.
- Blender's packed-image lazy decoding and animated-camera dependency evaluation required native-runtime fixes, both covered by the passing test.
- Live UI review found that a missing renderer could allow a starter-room build before comparison reported unavailable. A preflight guard now returns before any build, undo snapshot, busy state or provider call; three tests cover local refinement, remote refinement and explicit rebuild.

## Preserved backend

These files are byte-for-byte identical to the base revision:

- `gemini-proxy-worker.js`
- `gemini-transport.js`
- `worker-entry.js`
- `wrangler.jsonc`

Their SHA-256 values are included in the JSON result. This release does not redeploy the Cloudflare Worker, change secrets, move the persistent quota namespace, increase quota limits or introduce a new API subscription. Existing activation/runtime evidence remains in the earlier review documents.

## Publication and browser review

The first release, [`f0a7fd00c6cbab1eee1a3ce4f4fad4c33efd66d9`](https://github.com/damr1440/stage3d/commit/f0a7fd00c6cbab1eee1a3ce4f4fad4c33efd66d9), completed [GitHub Pages deployment successfully](https://github.com/damr1440/stage3d/actions/runs/48628681607). The published [studio](https://damr1440.github.io/stage3d/) was reloaded and exercised through its real controls.

Observed in the live page:

- New Build/Refine/Stop controls, camera/lens/focus/light controls and Blender export section loaded.
- The wizard exposes one/two-photo input and labels demo references as synthetic.
- **Clear Existing Scene Props** and **Start Camera & Put Me In This Set** are unchecked by default.
- Remote processing and continuous remote assist are unchecked by default.
- `add plant` creates one Studio Potted Plant while retaining the five existing template objects.
- `move Studio Potted Plant left` edits that object without adding another plant.
- `remove Studio Potted Plant` removes it; Undo restores it.
- `don't start my camera` reports no local changes and leaves the camera inactive.
- Blur comparison reports that it is unmeasured when WebGL2 is unavailable.
- Blender export explains that a WebGL2-capable browser is required instead of downloading an invalid scene.
- Reference comparison does not invent a similarity score when rendering is unavailable.

The final refinement preflight correction described above follows the observed first-release scene-bootstrap edge case. Its full-suite regression evidence is included in this revision. Publication verification does not establish the appearance of GPU-rendered scenes.

## Browser verification boundary

The available review browser reports that WebGL2 is unavailable. It can check loaded controls, local command routing, consent defaults and missing-capability messages. It cannot establish actual 3D rendering quality or real camera/lighting quality.

The automated results and live controls above do not claim a live end-to-end camera session.

Still requiring a capable device for visual acceptance:

- A real-room reconstruction, reference alignment and occlusion review.
- Real camera, microphone, matte and live lighting quality under different backgrounds.
- GPU render appearance and exported Blender appearance compared side by side.
- Physical OBS/meeting-app virtual camera routing.
- Codec-specific real recordings, mobile device performance and later Blender versions.

These are verification limits, not simulated successful checks. The implemented workflow and known approximation boundaries are described in [VIDEO-WORKFLOW-UPGRADE.md](VIDEO-WORKFLOW-UPGRADE.md).
