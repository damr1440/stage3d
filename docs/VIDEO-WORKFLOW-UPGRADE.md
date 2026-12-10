# Video Set Studio upgrade

Date: 2026-12-10. Base revision: `5560b769d0bd57b4e9040eabd3206d3c01b08ddb`.

This upgrade implements the practical workflow shown in [OpenAI's “Building 3D video sets with GPT-6.2 Astra” video](https://www.youtube.com/watch?v=tKoDPOrLMX0) within Stage3D's existing studio. The original 1:22 video and its visible transcript were reviewed. The timestamps below identify the demonstrated actions; they do not imply that Stage3D uses the same models or reconstruction system.

## Feature mapping

| Video action | Stage3D implementation | Practical boundary |
| --- | --- | --- |
| Two source frames establish a room, about 0:09 | Room-video decoding or two-photo import, frame provenance, approximate room construction and editable estimated props | Two uncalibrated views cannot establish hidden surfaces or physically accurate dimensions. One photo remains clearly labeled as duplicated. Demo views are labeled synthetic. |
| Presenter on a green screen, about 0:17 | Existing presenter layer and chroma key controls, local adaptive matte, camera start/stop controls | Matte quality depends on the background and image. The local matte is not advertised as a neural segmentation service. |
| Reconstruction continues in Blender, about 0:19 | A generated Python importer with real meshes, transforms, local packed images, camera, native DOF and lights | Export transfers the evaluated current frame. It does not run Codex or create a cloud Blender session. |
| Camera blur and studio lighting, about 0:27 | Lens presets, FOV and pose controls, saved reference camera, manual focus and blur, local edge-based blur comparison, key/fill/rim lighting | Lens presets assume a 36 mm sensor width. Blur and light power are estimates, not recovered camera metadata or photometric measurements. |
| Repeated visual comparison, about 0:32 | Awaited, cancellable local optimization; optional bounded Gemini proposals; measured history; best-result retention | The score measures rendered image agreement, not geometry accuracy. Unavailable pixels produce an unmeasured result, never a fabricated percentage. |
| Prompted set changes, about 0:38–0:42 | Local command handling plus validated optional AI plans for art, spaciousness, lighting, props and existing-object edits | Ambiguous object names are rejected. Camera activation requires a direct user command or button action. |
| Walk and edit like a game, about 0:52 | Existing first-person editing, WASD/arrow controls, sprint, elevation, click selection and optional transformed room bounds | Room bounds do not simulate collisions against furniture. |
| Virtual-background webcam, about 0:58 | Presenter compositing, Clean Feed, recording and OBS handoff instructions | OS-level virtual-camera routing requires an application such as OBS. Stage3D alone does not install a camera driver. |
| Live lighting follows the presenter, about 1:04 | Local pixel sampling from the selected ready source, bounded smoothing, status, stale-frame handling and optional explicit one-shot Gemini analysis | Continuous matching uses a local heuristic rather than the OpenAI Decisions API. It does not continuously send camera frames to a provider. |

For the full workflow directly inside the Simple toggle, see the [Simple video workflow guide](SIMPLE-VIDEO-WORKFLOW.md). The detailed controls below also remain available in Advanced.

## A complete session

### 1. Bring in reference views

Open **Set → Wizard**, or the **Room → 3D Set** button above the viewport. Choose **1–2 Photos**, a room video, an explicit camera snapshot or one of the demo rooms. A useful pair shows overlapping parts of the same room from different positions. Clearing existing props and starting a camera are separate options that are off by default.

Two photos are decoded independently. One photo is deliberately used for both slots and labeled as one view. The camera shortcut captures one snapshot; move the camera and use **Snap B** to establish a distinct second view. The app also detects very similar images as a warning, without claiming that similarity proves a shared camera position.

Images are restricted to PNG, JPEG, WebP and AVIF, up to 20 MiB each. Video input is bounded to 128 MiB and ten minutes. Decoded sources are checked for excessive dimensions, then resized proportionally to a longest side of 1,600 pixels for reconstruction. Video metadata and frame seeks have deadlines. Failed, cancelled or superseded imports release their object URLs and cannot overwrite newer reference selections.

These are application checks after the browser's media decoder is invoked. They do not establish a sandbox memory guarantee for every codec or malformed file.

### 2. Build once, then refine your work

**Build from Frames A + B** explicitly creates an approximate set. **Refine Current Set** preserves the current objects and edits while comparing the render against the reference. Use **Split Compare** to inspect the reference and render directly.

The local score is derived from a small normalized RGB image comparison. The optimizer actually awaits each pass, records its measured result and restores the best state if a later candidate is worse. There are no successful default scores when WebGL, canvas readback or a reference is unavailable. **Stop Comparison** cancels the active sequence; replacing the reference invalidates stale work and scores.

With consent and a configured Gemini connection, the studio can request up to three bounded refinement proposals. Malformed or extreme adjustments are rejected. Provider failure uses the local workflow, and cancellation prevents a late provider response from applying a stale result. There is no unlimited automatic retry loop.

### 3. Match camera and lighting

Expand **Camera, Focus & Studio Lights**. The lens presets provide starting FOVs using a 36 mm sensor-width assumption, clamped to the supported 18–90° range; the displayed FOV is authoritative, particularly for longer lenses. In Simple, these are labeled Wide, Natural, Close and Detail; yaw, pitch, roll and distance remain editable. Focus distance, depth range and blur have separate controls. **Focus Selected Object** enables autofocus on the current object. **Save Reference Camera** and **Recall Reference Camera** preserve a reusable framing in the scene.

**Compare Reference Blur** samples background edge detail in the reference and candidate renders. It selects the best measured candidate among a small bounded set of blur strengths. It leaves focus distance under user control and clearly reports when the image lacks enough detail to estimate blur.

Manual key-light direction, color and power, fill, rim and shadow-softness controls disable automatic light following so the next frame does not silently replace a deliberate adjustment. The renderer's light units and distances are scene units.

### 4. Direct and edit the set

Local examples include:

- `make room more spacious`
- `change picture on wall to ocean`
- `warm sunset lighting`
- `add plant`
- `move selected object left`
- `remove selected object`
- `walk mode`

Optional Gemini plans are parsed into a bounded schema before changing the scene. Object selectors resolve to an exact ID, exact name or one unique partial name. Ambiguous names do not move multiple objects. Invalid plans cannot create a demo room as a side effect. If a later application step fails, project and relevant runtime state are restored.

A casual mention of “camera,” “webcam” or meeting software does not authorize camera capture. Explicit camera commands are gated by user wording, including negation and informational-question handling. Enabling light matching alone does not start a camera. Camera access still uses the browser's permission prompt.

### 5. Walk through the room

Use **Walk (WASD)**, drag to look, Shift to move faster and E/C to rise or lower. Click an object to edit it. **Keep walk camera inside room** applies bounds using the room's current scale, rotation and dimensions. The movement delta is capped so returning from a background tab does not jump across the room.

### 6. Put yourself in the set and record

Choose **Put Me In 3D Video Set** when ready to request camera access. Chroma key works with an appropriate backdrop; the adaptive local matte is another option for suitable scenes. The explicit **Stop Camera & Microphone** control releases the active camera stream.

**Follow webcam lighting locally** samples the selected ready source, not an unrelated demo. Source status distinguishes live, waiting, held, paused and unreadable input. Sampling is throttled, duplicate video frames are ignored, stale measurements expire and extreme values are bounded. Dark frames remain dark rather than being assigned invented bright values. The loop has no provider call.

**Match Face Light** remains an optional one-shot AI-assisted action when Gemini is configured and consented. The selected image is subject to the existing transport privacy controls. It is distinct from the continuously running local matcher.

Choose **Clean Feed** for a view without editor controls. In OBS, capture that window and choose **Start Virtual Camera**, then select OBS Virtual Camera in the meeting application. Alternatively, share the Stage3D window directly. See the [official OBS guide](https://obsproject.com/kb/virtual-camera-guide).

**Record Take** uses the browser's supported recording format. Unsupported codecs, unavailable WebGL, blocked canvas capture and recorder failures produce clear messages. Recording cleanup stops only tracks owned by that recording and does not unexpectedly stop the shared microphone or stage audio.

### 7. Continue in Blender

Use **Continue in Blender → Export Blender Scene (.py)**. In Blender, open the downloaded file in the Scripting workspace and run it. The importer creates a new scene and retains existing scenes. Review the generated **Stage3D Import Notes**, then save your `.blend` file when ready.

The export includes selected captured room images and editable evaluated geometry, camera and lights. Live presenter/video layers and their generated contact shadows are excluded before texture readback. No provider request is needed. The full compatibility, material, animation and privacy details are in [BLENDER-EXPORT.md](BLENDER-EXPORT.md).

## Privacy, cost and compatibility

The existing protected Gemini transport and Cloudflare Worker are unchanged. This frontend upgrade does not modify the API key, HMAC secret, persistent quota binding, quota namespace, server model, request limits or deployment configuration.

Local imports, room heuristics, blur comparison, continuous lighting and Blender generation do not make provider requests. Remote assistance remains opt-in through the studio's existing per-tab consent. Secrets stay out of the exported scene. The upgrade adds no recurring API polling and no new paid service dependency.

The existing timeline, materials, scene editing, save/load, presenter controls and recording remain available. New helpers are dependency-free browser scripts; the main studio remains the existing application. Browser codec, microphone, speech-recognition and camera support still vary by platform.

OpenAI's video supplies the workflow reference. This release uses Stage3D's local tools and its existing optional Gemini service. It does not configure GPT-6.2 Astra, Codex or the Decisions API, and does not claim the demonstration's reconstruction fidelity.

## Verification

See [VIDEO-UPGRADE-VERIFICATION.md](VIDEO-UPGRADE-VERIFICATION.md) for the final full-suite count, browser observations, native Blender checks and untested areas. The suite includes actual extracted studio methods with mocked browser services, pure validation and geometry checks, the existing proxy/transport regressions and a native Blender import.

A test that passes with mocked image pixels establishes control flow and error handling, not the visual quality of a real room reconstruction. The available review browser lacks WebGL2, so actual rendered appearance, live camera quality and physical meeting-software routing remain manual checks for a capable device.
