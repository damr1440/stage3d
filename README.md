# Stage3D

A browser 3D studio for building, lighting, animating and recording editable video sets.

**[Open the studio](https://damr1440.github.io/stage3d/)**

## A simpler video-set workspace

Stage3D now opens with four steps around one large scene preview. The workflow is inspired by [OpenAI's two-frame video-set demo](https://www.youtube.com/watch?v=tKoDPOrLMX0):

| Step | What you do |
| --- | --- |
| **Room** | Add room photos or a video, build the set, then refine and compare. |
| **Edit** | Describe an edit, add props, resize the room, or select and adjust objects. |
| **Camera** | Choose framing, focus, blur, and lighting. Open fine controls when needed. |
| **Record** | Add a presenter, optionally include a microphone, record a take, open a clean feed, or export to Blender. |

The visible **Simple / Advanced** toggle keeps both designs available. **Simple** is the focused four-step workspace; **Advanced** restores the original editor with its full toolbar, templates, presets, timeline, materials, imported media, and detailed tools. The same toggle stays available in both layouts and remembers your selection on this browser. Switching back to **Simple** returns to the same scene and step. Switching layouts does not reload or reset the project. Your prompt draft stays in place across step changes and rejected edits.

The complete video-set workflow is now accessible inside **Simple**, with expandable controls for comparison and room alignment, wall art, exact object placement, touch walkthrough, camera and lighting, presenter cleanup, and Blender handoff. Presenter photos and clips can be imported locally. Optional dictation fills a draft for review; it never applies an edit automatically. See the [Simple video workflow guide](docs/SIMPLE-VIDEO-WORKFLOW.md).

Camera access starts only after an explicit capture or presenter action. The microphone is off by default in the simplified workspace. Stop controls stay above the preview while presenter setup, the camera, or recording is active. Advanced camera permissions can be cancelled safely; a late result cannot replace a newer camera request.

## Video Set Studio capabilities

- Import one room video or up to two room photos, with clear labels for distinct, duplicated and synthetic reference views.
- Build an approximate room with editable props, compare it against the reference, and refine the existing set without rebuilding your edits.
- Adjust lens, camera framing, focus, blur, key/fill/rim lighting and soft shadows.
- Change room size, wall art, lighting and objects using local commands or optional Gemini assistance.
- Walk around the room, select objects and edit them directly.
- Composite a presenter, follow lighting locally, show a clean feed and record a take.
- Export editable geometry, selected images, the current camera and lighting to Blender.

Start in **Room → Choose photos** or **Video**, or expand **Use a camera or example**. Select **Build my set**, then use **Refine** to improve the current room without rebuilding your edits. **Edit** contains the prompt and object controls; **Camera** contains framing and lighting.

The reconstruction is an image-based approximation, not calibrated photogrammetry. Visual agreement scores do not establish geometry accuracy. Continuous light matching runs locally without camera uploads. The existing Gemini integration remains optional and requires the studio's explicit consent controls; its separate remote-assist option remains off by default. This update does not configure OpenAI Codex or the Decisions API.

For meeting software, use **Clean Feed** with OBS Window Capture and OBS Virtual Camera, or share the studio window. A browser page does not install an operating-system camera device.

## Documentation

- [Simplified workspace design and verification](docs/SIMPLE-WORKSPACE.md)
- [Complete video workflow inside Simple](docs/SIMPLE-VIDEO-WORKFLOW.md)
- [Video workflow, feature mapping and limitations](docs/VIDEO-WORKFLOW-UPGRADE.md)
- [Blender export guide and verified native tests](docs/BLENDER-EXPORT.md)
- [Upgrade regression results](docs/VIDEO-UPGRADE-VERIFICATION.md)
- [Gemini proxy security review](docs/REVIEW.md)
- [Existing activation and quota configuration](docs/ACTIVATION.md)

## Run locally

Serve this directory over a local HTTP server, for example:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. A WebGL2-capable browser is required for 3D rendering and Blender scene evaluation. Camera and microphone access require a secure context and explicit browser permission. Supported video codecs, recording and speech input depend on the browser.

## Regression checks

Use Node.js 22 or later:

```sh
npm ci
npm test
npm run check
```

The test suite runs without provider credentials or live Gemini requests. Most browser integrations execute the real application methods with mocked browser and renderer services. When Blender is installed, a background Blender test imports a generated scene and checks native mesh, image, camera, lighting and animation behavior. It reports an explicit skip when Blender is unavailable.

The Worker, persistent quota binding, transport consent rules and production secrets are separate from this frontend upgrade. See the activation documentation before making backend configuration changes.
