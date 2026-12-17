# Contributing to airhands

Thanks for helping. This is a small, young project, so bug reports with a clear reproduction are as valuable as code.

## Setup

Requires Node 20+ and [pnpm](https://pnpm.io) (the version in `package.json`'s `packageManager`; `corepack enable` installs it).

```sh
pnpm install
pnpm test          # unit tests, no camera needed
pnpm typecheck
pnpm build         # builds packages/core/dist
pnpm smoke         # packs the build and installs it into an empty project (ESM, CJS, types)
pnpm demo          # example app at http://localhost:5173
```

## Repository layout

| Path | What |
| --- | --- |
| `packages/core/src` | the library: `input/` (camera, mock, stabilizer), `gestures/` (engine, classifiers, poses, motions), `interactions/` (presets), `three/` (three.js adapter), `r3f/` (React bindings), `testing/` |
| `packages/core/test` | unit tests (Vitest); the three.js and React tests run without a GPU or camera |
| `apps/demo` | example pages (gallery, solar system, model viewer, gesture lab, hardening report); Vite aliases `airhands` to the source, so edits show up live |

## Screenshots and the hosted demo

The images in `docs/media` are screenshots of the example pages with the synthetic hand. Every example page accepts `?mock` (start with the synthetic hand), `?clean` (hide the side panels) and, on the model viewer, `?explode=0.9`, so they can be captured without a camera, e.g. `http://localhost:5173/model-viewer.html?mock&clean&explode=0.9`. Keep images small (PNG under ~300 kB); put videos on GitHub Releases or a video host, not in the repo.

The demo site is built and published to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` that touches `apps/demo` or the library source. Locally, `DEMO_BASE=/airhands/ pnpm -C apps/demo build` reproduces the sub-path build.

## Ground rules

- **Tests come with behaviour changes.** Hand input is simulated with `MockSource` and `makeHand` (see `test/`), so almost everything can be tested without a camera. Real-camera behaviour can't, so say in the PR what you tried by hand.
- **Keep defaults safe and everything overridable.** New behaviour should be off or harmless by default and configurable through an option, not hard-coded.
- **No new runtime dependencies** without discussion. three, React and React Three Fiber are optional peers; the core must not import them.
- **Coordinates:** hand landmarks are normalized image space (x right, y down, mirrored for a selfie camera). Gestures are classified on the raw image; everything downstream receives viewport space (see *Viewport mapping* in the README).
- **Document it.** Public options get a doc comment; user-facing features get a section in `packages/core/README.md` and an entry in `packages/core/CHANGELOG.md`.

## Reporting a bug

Open an issue with: browser and OS, camera, airhands version, what you did, what you expected and what happened. For tracking or gesture problems, please attach a **hardening report** (`pnpm demo`, then `/hardening.html`): it measures dropouts, flicker and false positives for your setup.

## Pull requests

1. Fork, branch, make the change with tests.
2. `pnpm typecheck && pnpm test && pnpm build && pnpm smoke` should all pass (CI runs the same).
3. Describe the change and how you checked it. Small, focused PRs are easier to review.

By contributing you agree that your contribution is licensed under the project's MIT license, and to follow the [code of conduct](CODE_OF_CONDUCT.md).
