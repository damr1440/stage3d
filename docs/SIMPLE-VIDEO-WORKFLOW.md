# Complete video-set workflow in Simple

Date: 2026-12-10. Base: `791f087043232594aacbe30dcf942c78a1cd2b06`.

This release brings the practical workflow from the [OpenAI video supplied by the user](https://www.youtube.com/watch?v=tKoDPOrLMX0) into the **Simple** side of Stage3D's **Simple / Advanced** toggle. The original editor remains available under Advanced, with the same scene. The existing [video review and feature mapping](VIDEO-WORKFLOW-UPGRADE.md) documents the demonstrated sequence and its boundaries.

## What is available in Simple

| Video workflow | Where to use it | This release adds |
| --- | --- | --- |
| Capture two room views and construct a set | Room | Replace A or B independently; preserve the other view and its provenance. Existing two-photo, video and camera capture remain available. |
| Compare the reference and iterate | Room → Comparison & room alignment | Active compare state, a 5–95% wipe, one to three optional AI passes, history with critique and source labels, direct corner alignment without switching layouts. |
| Change artwork, space and objects | Edit | Six wall-art presets, local artwork upload, explicit AI artwork generation, all six prop types, exact XYZ position/rotation/scale, color/material/opacity, naming, visibility and depth/rotation nudges. |
| Direct the set with a prompt | Edit | Existing local and optional remote edits plus optional dictate-to-draft. The transcript must be reviewed and explicitly applied. |
| Match camera, focus and lights | Camera | Four framing buttons, selected-object autofocus, detailed pose and target, visible blur status, saved camera, all six lighting moods and manual light controls. |
| Walk and edit inside the room | Edit → Walk through the set | Touch-friendly movement and look buttons, explicit room-boundary toggle, existing WASD and drag-to-look support. |
| Composite a presenter | Record | Local photo or clip import; all seven matte modes; key color, sampling, clean plate, edge/spill/light-wrap controls; sizing, mirror, shadow, scene blend and framing. |
| Record, use a virtual background or continue in Blender | Record | Visible Play/Pause scene for uploaded clips and concrete Blender opening steps. Existing take recording, clean feed, OBS handoff, stills and animated-video export remain available. |

Four steps remain visible. Exact controls are grouped in expandable sections; they do not require an Advanced-mode detour. The toggle still remembers the chosen mode on this browser, and changing it preserves the scene and draft.

## Suggested session

1. In **Room**, choose two overlapping photos or a room video. Replace only A or B if one angle needs changing. Build the set, then use Refine and Compare. Expand comparison controls to change the wipe or cap optional AI passes.
2. In **Edit**, adjust room spaciousness and add props. Select an object for precise transforms and materials. Expand wall art to choose a local preset, upload your image or explicitly ask the enabled AI connection for new artwork.
3. In **Camera**, choose a framing preset, set focus and blur, and shape the lighting. Fine controls expose camera target coordinates, angles, light direction and saved framing. The displayed field of view is authoritative; the preset labels do not promise exact lens metadata.
4. In **Record**, start a camera with the microphone off by default, or choose a local presenter image/clip. Choose a matte method and expand cleanup controls if needed. For a clean-room plate, keep the camera fixed and step out of view before capturing, then return.
5. Use **Play scene** to preview imported video and animation. Clip audio is muted. Record a take or open Clean feed. To continue in Blender, export the `.py` importer, open it in Blender's Scripting workspace, run it, and save the resulting scene as a `.blend` file.

## Validation and state preservation

### References and artwork

Reference replacement and artwork upload accept PNG, JPEG, WebP or AVIF up to 20 MiB. Decoded dimensions are bounded to 8,192 pixels on either side and 16,777,216 pixels in total. The existing room-image decoder creates a proportionally reduced working canvas with a maximum side of 1,600 pixels. Decoder timeouts and cancellation release temporary URLs.

Pending work checks ownership before applying a result. Changing the project, replacing references, changing the target selection/objects or issuing a newer artwork action prevents stale artwork from overwriting the current scene. Failed input leaves the current image intact.

Wall-art replacement now creates a fresh asset key and texture. The prior asset remains available to Undo and Redo; replacing the picture no longer overwrites the texture that the older project snapshot references.

### AI artwork

AI artwork is an explicit action through the existing consent-aware Gemini transport. It sends the artwork description, with no image attachment from this action. A returned drawing must be bounded, valid static SVG. Only a restricted set of shapes, gradients and presentation attributes is rasterized. Scripts, external resources, embedded images, CSS, animation and unsupported elements are excluded.

If the provider is unavailable, rejects the request, returns unsupported content or the scene changes before completion, the artwork is not applied. The app does not substitute a preset and label it as successful custom generation. Local presets and uploads remain available.

### Presenter imports and cleanup

Presenter images use the same accepted image formats and 20 MiB cap. Presenter clips accept MP4, WebM or QuickTime containers up to 128 MiB and ten minutes, subject to the browser's codec support. Dimensions have the same 8,192-side and 16-megapixel limits. These are application validation checks; a browser must first decode metadata/media, so they are not a hard decoder-memory sandbox.

A new source is decoded before it is inserted into the scene. Project identity, selected presenter, presenter contents, request ownership and competing camera setup are checked before commit. Rejected or superseded files release their new URLs. Existing imported assets are retained for Undo; video entries that are no longer referenced by the scene are paused instead of continuing to decode in the background.

Backdrop sampling and empty-room capture require a ready real camera or uploaded frame. They never use the legacy demo fallback. Clean-room mode requires a compatible plate. A captured plate belongs to its source media or camera session and current project; it cannot subtract another presenter's background after a source switch, camera restart or project restore. Plate pixels themselves are runtime media, so Undo/project replacement invalidates incompatible plate ownership and a fresh capture may be required.

Presenter settings use a strict whitelist with bounded numbers and booleans. Invalid mixed edits make no partial changes and create no undo entry. Blending/framing edits operate on the chosen presenter and do not implicitly add a demo presenter.

### Dictation and movement

Dictation is optional and starts only from its button in a supported browser. A browser speech service may process the audio. A transcript fills the edit draft and never executes the prompt. New typing takes precedence over late recognition results. Leaving Edit, selecting Advanced, losing window focus, stopping dictation or destroying the workspace cancels the active session and invalidates its UI owner.

Touch walkthrough uses individual bounded steps. It does not synthesize keyboard events or retain held keys, so releasing a touch cannot leave continuous movement stuck on. Existing keyboard navigation remains separate. Room boundaries do not simulate collisions with furniture.

## Privacy and cost

The frontend adds no recurring provider polling and no new service dependency. Local imports, manual editing, touch navigation, keying and continuous light following do not call a model. Camera and microphone use remain explicit; imported clip audio is muted, and a live microphone remains a separate opt-in. Dictation has its own browser-service disclosure.

Optional AI actions continue through the previously hardened consent and quota controls. The Worker, Gemini transport, Wrangler configuration, secrets, model configuration and Cloudflare deployment are unchanged by this release. Uploaded content stays in the current browser session unless the user separately chooses an AI action that includes that scene or source. Export/save controls remain explicit.

## Verified scope and limits

The complete automated run is recorded in [test results](simple-workspace-test-results.json) and [test output](simple-workspace-tests.txt). Tests execute the actual workspace module, adapter and selected core methods with mocked media/provider services where needed; the suite also includes the existing native Blender importer verification.

The available live review browser has no WebGL2. It can verify deployed controls, layout switching, drafts, prerequisites and non-rendering edits. It cannot certify real GPU rendering, physical camera or microphone capture, codec quality or actual meeting-app routing. Those remain device-dependent checks on a capable browser.

This release makes the demonstrated workflow accessible; it does not install OpenAI Codex, configure an OpenAI Decisions API integration or claim matching reconstruction fidelity. Stage3D uses approximate image-based room geometry, local heuristics and its existing optional Gemini integration. Comparison percentages measure sampled RGB image agreement, not geometry accuracy. Clean feed uses browser sharing or OBS for a system virtual camera. Blender export transfers the evaluated scene and excludes live presenter layers.
