# airhands

Hand-gesture control for 3D scenes in the browser. Webcam hand tracking ([MediaPipe](https://ai.google.dev/edge/mediapipe)) → stable gestures → ready-made interactions → your three.js / React Three Fiber scene. Every default can be overridden.

> **Status: alpha (`0.1.0-alpha`).** The API may still change, and the default thresholds were tuned on one webcam. Feedback and bug reports are very welcome.

<p align="center">
  <a href="https://yash-931.github.io/airhands/gallery.html"><img src="https://raw.githubusercontent.com/Yash-931/airhands/main/docs/media/exploded-reactor.png" alt="A holographic reactor taken apart with hand gestures" width="720"></a>
</p>

<p align="center"><b><a href="https://yash-931.github.io/airhands/gallery.html">Try it live →</a></b> (works with your webcam, or a built-in synthetic hand)</p>

<!-- TODO: add a short hero GIF of a real hand here -->

```ts
import { AirHands } from 'airhands'
import { control, handOverlay } from 'airhands/three'

const kit = await AirHands.start({ video })
control(kit, mesh, { camera })        // pinch-drag moves, fist-drag rotates, two-hand pinch scales
handOverlay(kit, scene, { camera })   // glowing hand skeleton
```

**What you get:** grab / rotate / scale / explode / swipe interactions, custom gestures and motions recorded by example, exploded views of glTF models with parts you can pull out, push/pull depth, throwing physics, hit-testing across many objects, a React Three Fiber binding, and a camera-less test harness. Video never leaves the browser.

**Documentation:** [`packages/core/README.md`](packages/core/README.md) (install, quick start, API, recipes, troubleshooting, privacy) · [`packages/core/CHANGELOG.md`](packages/core/CHANGELOG.md)

## Try the examples

**Live:** [https://yash-931.github.io/airhands/gallery.html](https://yash-931.github.io/airhands/gallery.html). Or run them locally:

```sh
pnpm install
pnpm demo        # http://localhost:5173/gallery.html
```

| Page | What it shows |
| --- | --- |
| `/gallery.html` | index of everything below |
| `/solar-system.html` | grabbing planets that spring back, widening orbits with two fists, swipes to change speed |
| `/model-viewer.html` | drop any glTF/GLB, explode it, pull parts out, choose how parts are found |
| `/gesture-lab.html` | record your own poses and motions and map them to actions |
| `/` and `/r3f.html` | the playground in plain three.js and as React components |
| `/diagnostics.html`, `/hardening.html` | live gesture confidence; a test-run report for your camera and lighting |

All pages work without a camera too ("Run without camera" uses a synthetic hand).

<table>
  <tr>
    <td><a href="https://yash-931.github.io/airhands/solar-system.html"><img src="https://raw.githubusercontent.com/Yash-931/airhands/main/docs/media/solar-system.png" alt="Solar system example"></a><br><sub>Solar system: pick planets up, widen the orbits with two fists</sub></td>
    <td><a href="https://yash-931.github.io/airhands/gesture-lab.html"><img src="https://raw.githubusercontent.com/Yash-931/airhands/main/docs/media/gesture-lab.png" alt="Gesture lab example"></a><br><sub>Gesture lab: record your own gestures and map them</sub></td>
  </tr>
</table>

<sub>Screenshots use the built-in synthetic hand.</sub>

## Repository

| Path | What |
| --- | --- |
| [`packages/core`](packages/core) | the published `airhands` package (`airhands`, `airhands/three`, `airhands/r3f`, `airhands/testing`) |
| [`apps/demo`](apps/demo) | the example app; it aliases `airhands` to the package source, so edits show up live |

```sh
pnpm test         # unit tests, no camera needed
pnpm typecheck
pnpm build        # packages/core/dist
pnpm smoke        # pack the build, install it into an empty project, check ESM, CJS and types
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md) and the [code of conduct](CODE_OF_CONDUCT.md). Third-party notices: [`packages/core/THIRD_PARTY_NOTICES.md`](packages/core/THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE)
