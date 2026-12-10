# Stage3D: simplified video-set workspace

Date: 2026-12-10

## Result

The default workspace now follows **Room → Edit → Camera → Record**. One large scene preview sits beside one contextual control panel. On narrow screens the controls sit below the preview, and the workflow navigation stays available at the top. A quiet ivory, gray and green palette replaces the crowded default toolbar.

The redesign uses the existing Stage3D scene and rendering engine. It preserves the full editor, templates, timeline, materials, imported media, scene save/open, keyboard controls in the full editor, Gemini consent controls, and Blender export. Switching between layouts does not reload or replace the project.

## Workflow

| Step | Main tools | Further controls |
| --- | --- | --- |
| Room | Photo/video import, independent reference A/B replacement, build, refine, compare | Camera capture, examples, comparison wipe, AI pass limit, critique history, corner alignment without leaving Simple |
| Edit | Persistent edit draft, optional dictation, all six props, room size, object selection | Wall art presets/upload/optional AI, XYZ transforms, materials, visibility, duplicate/remove, touch walkthrough and bounds |
| Camera | Framing presets, distance, focus, blur, lighting moods | Exact pose and target, selected-object autofocus, key/fill/rim lights, color, shadows, saved camera and blur status |
| Record | Explicit live or uploaded presenter, optional microphone, play/pause, record/stop | Seven matte methods, verified-source key/plate capture, edge/lighting/placement controls, local light follow, clean feed, still/video/Blender export |

The header provides Undo, a Project menu for Save/Open/Redo, AI settings, and a **Simple / Advanced** toggle. **Advanced** restores the original editor, including its full toolbar, templates, presets, hierarchy, inspector, timeline, materials, imports and exports. A dedicated top bar keeps the same toggle visible without crowding the original toolbar. **Simple** returns to the same simple-workspace step. The selected layout is remembered on this browser; storage restrictions do not prevent switching. Orbit/Walk stays above the preview. Camera and recording stop controls remain reachable when changing steps.

This interface follows the capture, reconstruction, iteration, direction, camera and broadcast sequence shown in the [OpenAI video supplied by the user](https://www.youtube.com/watch?v=tKoDPOrLMX0). It does not configure OpenAI Codex or the Decisions API. Optional remote assistance continues through the existing Gemini connection; local tools remain available independently.

## Interaction and preservation decisions

- All four panels stay mounted. Step changes, state refreshes and layout changes retain draft text and focused controls. The prompt clears only after a successful edit and only if the user has not typed a newer draft while it runs.
- Rejected, ambiguous, unsupported and rolled-back edits retain the draft. Rollback remains handled so the local parser does not apply a second edit after a failed remote plan.
- Sliders commit on change, producing a single edit rather than an undo entry for every input event. Room spaciousness skips unchanged values and records an undo snapshot.
- Original editor elements and event bindings remain mounted. The simplified layout hides them with a scoped body class. Missing workspace initialization falls back to the original editor.
- Metadata reads do not create a room, select an example or mutate the project. The adapter reads the current project binding after undo/import replaces it.
- User-provided labels use text nodes. Image previews are limited to inline image data URLs. The workspace module adds no network calls. It stores only the selected layout under `stage3d.workspace-mode.v1`; no scene, prompt, media or credentials are stored by the toggle.
- Default animation playback pauses for set editing. Simple includes a Play/Pause scene control for imported clips. The full timeline remains available, and Space can toggle playback when a text field or control does not own the key.
- Clean feed hides all new chrome while retaining the existing exit control.

## Camera and privacy behavior

The simplified workspace opens no camera on mount or navigation. Presenter setup and room capture require explicit actions. The microphone checkbox starts off; camera-only capture requests audio:false. A room snapshot uses a temporary video-only stream unless an already active webcam can be reused, and temporary tracks are stopped after the frame is captured.

Starting a presenter prepares a detached object and commits it only after a decoded frame is available. It preserves existing scene props, does not create a demo on failure, and does not silently run AI calibration. A stopped or superseded permission request cannot add a presenter later. Each request owns its stream; stale completion cannot replace or stop a newer request, including one started in the full editor.

The shared camera method checks ownership after permission, playback, frame decoding and device enumeration. Cancellation makes the simplified control usable again immediately, even if the browser permission dialog has not yet settled. The browser itself controls permission-dialog dismissal.

Continuous lighting matching remains local. Optional one-frame AI analysis follows existing consent settings. No Worker bindings, quota limits, secrets, provider configuration or Cloudflare deployment are changed by this redesign.

The [Simple video workflow guide](SIMPLE-VIDEO-WORKFLOW.md) details the expanded controls, file validation, stale-result protection, source-specific empty-room plates and honest AI-art failure behavior.

## Verification

See [machine-readable results](simple-workspace-test-results.json) and [complete test output](simple-workspace-tests.txt). **471 tests passed, with zero failures, cancellations or skipped tests.** This release adds **59 regressions** to the previous 412-test suite. Existing security, quotas, consent, import, renderer integration, director, recording and native Blender export coverage remains included.

| Workspace/media suite | Tests | What it exercises |
| --- | ---: | --- |
| Actual workspace adapter | 58 | State/ownership, bounded edits, imports and races, camera guards, SVG artwork, dictation and routing |
| Actual workspace DOM module | 38 | Four steps, original-editor preservation, drafts/focus, all new controls, prerequisites, playback, dictation cancellation and safe labels |
| Actual camera methods | 6 | Permission/playback/frame/device-enumeration cancellation and disposal of only stale request streams |
| Actual media and artwork state methods | 10 | Source-specific plates, unused-video pause, actual Undo/Redo and preservation of previous art textures |

The toggle tests verify remembered selection, blocked storage, keyboard focus, existing full-editor links, mobile pane state, and preservation of every original element and existing sample listeners using the actual application HTML. Switching modes does not alter scene or hardware state.

The existing director suite also checks explicit applied/rejected results and rollback draft retention. Tests execute the application methods and DOM module with mocked browser/media/provider services where appropriate. The installed native Blender integration verifies a generated scene separately.

JavaScript modules and the main inline application script are syntax-checked. The Worker, transport, Wrangler configuration, Worker entrypoint, video-tools module and Blender exporter are verified byte-for-byte unchanged from the prior release.

## Practical limits

Visual layout review and live browser checks are recorded separately from mocked tests. The cloud browser used for review lacks WebGL2, so it can verify the interface, navigation and non-rendering actions but cannot certify GPU visuals, physical camera/microphone capture or a real recording. Reference imports and project tools remain available there; rendering-dependent actions explain the missing prerequisite.

Room reconstruction remains approximate. Synthetic examples do not contain measured second-angle depth, and visual agreement scores do not establish geometry accuracy. A browser clean feed can be shared or captured by OBS; it does not install an operating-system webcam device. Native Blender export omits live presenter layers as before.

## Run

```sh
npm ci
npm test
npm run check
python3 -m http.server 8000
```

Use a WebGL2-capable browser for the 3D viewport. Camera access requires a secure context and browser permission. The new `linkedom` package is a development-only DOM test dependency and adds no runtime dependency to the published studio.
