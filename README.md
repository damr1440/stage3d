# Stage3D

A browser 3D studio for building, lighting, animating and recording editable video sets.

**[Open the studio](https://damr1440.github.io/stage3d/)**

## Video Set Studio

The **Set** tab brings together the workflow demonstrated in [OpenAI's two-frame video-set demo](https://www.youtube.com/watch?v=tKoDPOrLMX0):

- Import one room video or up to two room photos, with clear labels for distinct, duplicated and synthetic reference views.
- Build an approximate room with editable props, compare it against the reference, and refine the existing set without rebuilding your edits.
- Adjust lens, camera framing, focus, blur, key/fill/rim lighting and soft shadows.
- Change room size, wall art, lighting and objects using local commands or optional Gemini assistance.
- Walk around the room, select objects and edit them directly.
- Composite a presenter, follow lighting locally, show a clean feed and record a take.
- Export editable geometry, selected images, the current camera and lighting to Blender.

Start with **Set → Wizard → 1–2 Photos / Room Video**, or choose a demo. Then select **Build from Frames A + B** in the Set tab. Use **Refine Current Set** for subsequent comparisons and **Camera, Focus & Studio Lights** to adjust framing and lighting.

The reconstruction is an image-based approximation, not calibrated photogrammetry. Visual agreement scores do not establish geometry accuracy. Continuous light matching runs locally without camera uploads. The existing Gemini integration remains optional and requires the studio's explicit consent controls; its separate remote-assist option remains off by default. This update does not configure OpenAI Codex or the Decisions API.

For meeting software, use **Clean Feed** with OBS Window Capture and OBS Virtual Camera, or share the studio window. A browser page does not install an operating-system camera device.

## Documentation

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
npm test
npm run check
```

The test suite runs without provider credentials or live Gemini requests. Most browser integrations execute the real application methods with mocked browser and renderer services. When Blender is installed, a background Blender test imports a generated scene and checks native mesh, image, camera, lighting and animation behavior. It reports an explicit skip when Blender is unavailable.

The Worker, persistent quota binding, transport consent rules and production secrets are separate from this frontend upgrade. See the activation documentation before making backend configuration changes.
