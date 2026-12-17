# Third-party notices

airhands itself is MIT licensed (see `LICENSE`). It uses the following third-party software and data.

## Bundled as a dependency

- **@mediapipe/tasks-vision** (pinned to one exact version) — Apache License 2.0, © Google LLC.
  https://github.com/google-ai-edge/mediapipe

## Loaded at runtime (not included in this package)

When you start camera tracking, the browser downloads, by default:

- the MediaPipe **WASM runtime** from `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@<version>/wasm` (the same
  Apache-2.0 package as above), and
- the **Hand Landmarker model** (`hand_landmarker.task`) from
  `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`.
  The model is provided by Google; see its model card in the MediaPipe documentation for its license and intended use.

Both can be served from your own host (`camera: { wasmPath, modelPath }`).

## Peer dependencies (installed by you, not bundled)

- **three** — MIT.
- **react** — MIT.
- **@react-three/fiber** — MIT.
