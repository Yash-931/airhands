# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows
[Semantic Versioning](https://semver.org/). While the version is `0.x`, minor releases may include breaking changes.

## [Unreleased]

## [0.1.0] - 2026-12-23

The first release under the `latest` npm tag, which a plain `npm install airhands` gets. It is `0.1.0-beta.0` plus engage mode.

### Added

- **Engage mode** (`engage` option, off by default): hands act only after someone takes control by holding an open hand still (0.6 s), and let go once no hand has been in view for 1.5 s. Until then gestures, interactions, swipes, recorded motions and stage hover stay silent; frames keep arriving. `kit.engaged`, `kit.engage()`, `kit.disengage()`, `kit.setEngage()`, events `engage:start`, `engage:end` (with a `reason`) and `engage:progress`. `handOverlay` draws hands faint and fills a ring around the palm while the wake gesture is held (`engageFeedback: false` turns it off). React: the provider's `engage` prop (updates live) and `useEngaged()`.
- The example playground has a "Hold to start" switch.

### Changed

- The example app works on phones and tablets: the controls become a bottom sheet on phones, each scene fits the space the panel leaves free, and controls are at least 44 px tall on touch screens. The panel also closes on a click or tap outside it, or on Escape.

### Known limitations

- Engage mode's defaults (`holdMs`, `maxSpeed`, `releaseAfterMs`) have not been tried on a real webcam yet.
- The limitations listed under `0.1.0-beta.0` still apply.

## [0.1.0-beta.0] - 2026-12-19

First beta. Published under the `next` npm tag. The example app has a new interface (no change to the library API).

### Added

- **Tracking:** `AirHands.start()` wires a webcam (MediaPipe HandLandmarker, lazy-loaded, GPU with CPU fallback) through One Euro smoothing into the gesture engine. Any `InputSource` can replace the camera; `MockSource` and `makeHand` support camera-less tests.
- **Gestures:** `pinch`, `fist`, `open`, `point` with hysteresis and hold-time debounce; `kit.gesture()` to define or replace gestures.
- **Interactions (presets):** `grab`, `rotate`, `scale` (two-hand pinch, with roll), `explode` (two fists pulled apart) and `swipe`, each configurable (`gesture`, `anchor`, ...) or removable. A plugin API (`kit.use`) on which the presets are built.
- **Custom gestures by example:** `kit.record()` / `fromTemplate()` for poses (with "not this" examples and mirror matching), `kit.recordMotion()` / `kit.motion()` for movements.
- **three.js adapter (`airhands/three`):** `control`, `createStage` (hit-testing across objects, hover, per-object options), `handOverlay`, `createHologram`, `videoBackground`, `loadModel` (glTF/GLB), `createExplodedView` (parts by hierarchy, `depth` or `names`), pull-out parts with snap-back, push/pull depth, throwing physics (`inertia`, off by default, switchable at runtime with `stage.configure`), adaptive resolution.
- **React Three Fiber (`airhands/r3f`):** `<AirHandsProvider>`, `<Stage>`, `<Interactive>`, `<Hologram>`, `<Model>`, `<HandOverlay>`, `<VideoBackground>` and hooks (`useAirHands`, `useGesture`, `useCustomGesture`, `useCustomMotion`, `useGestureRecorder`).
- **Viewport mapping:** `fit` (`stretch`, `cover`, `contain`), `zone` ("reach") and camera selection options.
- **Steady hand labels:** continuity-based Left/Right stabilization (`stabilizeHandedness`).

### Known limitations

- Defaults for swipes, motions, push/pull and throwing were tuned on a single webcam and browser.
- Safari, Chrome and mobile browsers are untested.
- No WebXR / headset input, no finger-level motion gestures.
