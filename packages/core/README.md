# airhands

Control 3D objects with your hands, in a few lines. Webcam hand tracking (MediaPipe) → stable gestures → ready-made interactions → your scene. Everything has a sensible default and everything can be overridden.

<p align="center">
  <a href="https://yash-931.github.io/airhands/gallery.html"><img src="https://raw.githubusercontent.com/Yash-931/airhands/main/docs/media/exploded-reactor.png" alt="A holographic reactor taken apart with hand gestures" width="640"></a>
</p>

**[Try it live →](https://yash-931.github.io/airhands/gallery.html)** (webcam, or a built-in synthetic hand)

```ts
import { AirHands } from 'airhands'
import { control, createHologram, handOverlay } from 'airhands/three'

const kit = await AirHands.start({ video: document.querySelector('video')! })

control(kit, hologram, { camera })   // pinch-drag moves, fist-drag rotates, two-hand pinch scales + rolls
handOverlay(kit, scene, { camera })  // glowing hand skeleton
```

That's the whole integration. Hand tracking runs fully in the browser; video never leaves the page. Using React Three Fiber? See [React Three Fiber](#react-three-fiber-airhandsr3f).

> **Status: early release (0.x).** The API can still change between minor releases, and the defaults were tuned on one webcam. See [Known limits](#known-limits) and the [changelog](CHANGELOG.md).

**Contents:** [Install](#install) · [Quick start](#quick-start) · [Defaults](#defaults) · [Override anything](#override-anything) · [Engage mode](#engage-mode-take-control-on-purpose) · [three.js](#threejs-adapter-airhandsthree) · [React Three Fiber](#react-three-fiber-airhandsr3f) · [Your own gestures](#your-own-gestures-record-by-example) · [Motion gestures](#motion-gestures-swipes-and-recorded-movements) · [Exploded view](#exploded-view-take-it-apart) · [Models](#your-own-3d-models-gltf--glb) · [Performance](#performance) · [Camera and view](#camera-video-background-and-reach) · [Testing](#testing-without-a-camera) · [Options](#options) · [Browser support](#browser-support) · [Privacy](#privacy-and-network-requests) · [Troubleshooting](#troubleshooting) · [Known limits](#known-limits)

## Install

```sh
npm install airhands
npm install three        # only if you use airhands/three or airhands/r3f
npm install react @react-three/fiber   # only if you use airhands/r3f
```

Requires a browser with `getUserMedia` and WebGL, served over **HTTPS or `localhost`** (browsers block camera access otherwise). The MediaPipe WASM runtime and hand model (~10 MB) load from a CDN on first start; see [Privacy](#privacy-and-network-requests) and [Self-hosting the model](#self-hosting-the-model). ESM and CommonJS builds and TypeScript types are included; the package is `sideEffects: false` and importing it does not touch the camera or the DOM (it is safe to import during server-side rendering; start tracking on the client).

## Quick start

**Plain three.js** (see the intro above): start the kit, call `control(kit, object, { camera })` for one object, or `createStage(kit, { camera })` + `stage.add(...)` when gestures should act on whichever object is under the hand.

**React Three Fiber:**

```tsx
import { Canvas } from '@react-three/fiber'
import { AirHandsProvider, Stage, Interactive, HandOverlay } from 'airhands/r3f'

export function App() {
  return (
    <AirHandsProvider>
      <Canvas>
        <Stage>
          <Interactive glow>
            <mesh>
              <torusKnotGeometry args={[0.7, 0.23, 128, 24]} />
              <meshNormalMaterial />
            </mesh>
          </Interactive>
          <HandOverlay />
        </Stage>
      </Canvas>
    </AirHandsProvider>
  )
}
```

Pinch and drag to move, make a fist and drag to rotate, pinch with both hands to scale. The repository's example app (`pnpm demo`) has a gallery of larger examples: a solar system, a model viewer with exploded views, a gesture lab and a hardening report page.

## Defaults

| Interaction | Gesture | Event | What it reports |
| --- | --- | --- | --- |
| `grab` | one-hand **pinch** + drag | `grab:start/update/end` | position, delta, total (normalized 0–1, x right, y down) |
| `rotate` | one-hand **fist** + drag | `rotate:start/update/end` | yaw/pitch delta + total, radians |
| `scale` | **two-hand pinch** | `scale:start/update/end` | scale ratio, roll (radians), center + center delta, both pinch points |
| `explode` | **two fists** pulled apart | `explode:start/update/end` | `amount` (spread / `range`, negative when pushed together), delta, distance, center, both palm centers |
| `swipe` | quick sweep of a free hand | `swipe`, `swipe:left/right/up/down` | direction, speed, distance, hand (once per swipe; see [Motion gestures](#motion-gestures-swipes-and-recorded-movements)) |

Underneath sit four raw gestures: `pinch`, `fist`, `open`, `point`, each emitting `<gesture>:start`, `:update`, `:end`.

With one pinching hand you grab; add the second pinching hand and it switches to scale; release one and it returns to grab. Interactions hold through brief tracking dropouts.

## Override anything

Three layers, use whichever fits:

**1. Listen to raw gestures and do your own thing**

```ts
kit.on('pinch:start', (e) => console.log(e.handedness, 'pinched'))
kit.on('fist:end', () => reset())
kit.on('*', (e) => log(e))                 // every gesture and interaction event
```

**2. Turn presets off, or tune them**

```ts
await AirHands.start({ video, presets: false })                          // no built-in interactions
await AirHands.start({ video, presets: { rotate: false } })              // everything but rotate
await AirHands.start({ video, presets: { rotate: { gain: Math.PI } } })  // slower rotation

kit.disable('grab')   // at runtime; also works on gestures: kit.disable('fist')
kit.enable('grab')
```

**3. Define or replace gestures**

```ts
// Confidence 0..1 from the 21 landmarks (indices in `LM`). Hysteresis + debounce are built in.
kit.gesture('gun', (hand) => /* ... */ 0, { enter: 0.8, exit: 0.5, minHoldMs: 100 })

kit.gesture('pinch', myBetterPinch)   // reusing a built-in name replaces it
```

**3b. Use a different gesture for a built-in action**

Every preset takes the gesture that triggers it (a built-in or a recorded one) and what on the hand it follows:

```ts
kit.gesture('peace', fromTemplate(template))            // your recorded pose

await AirHands.start({ video, presets: {
  rotate: { gesture: 'peace', anchor: 'palm' },         // rotate with a peace sign instead of a fist
  grab:   { gesture: 'point', anchor: 'index' },        // drag with a pointing finger, following the fingertip
  scale:  { gesture: 'open' },                          // two open hands scale
  explode:{ gesture: 'fist' },                          // (the default)
} })

kit.use(rotatePlugin({ gesture: 'peace' }))             // or swap one later; a plugin of the same name replaces the preset
```

`anchor` is `'pinch'` (between thumb and index), `'palm'` or `'index'`. Defaults: grab `pinch`/`pinch`, rotate `fist`/`palm`, scale `pinch`/`pinch`, explode `fist`/`palm`. Pick poses that don't overlap (two presets on the same pose will both fire). Hover and hit-testing still use the pinch point.

**3c. Add new functionality on a recorded gesture**: no preset needed, just listen: `kit.on('peace:start', () => toggleLights())`, `kit.on('peace:end', ...)`, or `useGesture('peace:start', ...)` in React.

**4. Write a plugin** (the built-in presets are plugins on this same API)

```ts
kit.use({
  name: 'shake',
  install(kit) {
    return kit.onFrame((frame) => { /* ... */ kit.emit('shake', { strength: 1 }) })  // return cleanup
  },
})
```

A plugin with the same name as a preset replaces it. Don't name custom gestures or plugins `grab`, `rotate`, `scale`, `explode`, `swipe` or `engage`. In [engage mode](#engage-mode-take-control-on-purpose) frames keep arriving while nobody is in control, so a plugin that acts on frames directly should check `kit.engaged`.

## Engage mode (take control on purpose)

Without it, every hand in view is live input, so reaching for a mug can grab an object. With `engage` on, hands do nothing until someone holds an open hand still for a moment, and control ends once no hand has been in view for 1.5 s:

```ts
const kit = await AirHands.start({ video, engage: true })

kit.on('engage:start', () => (hint.hidden = true))                // someone took control
kit.on('engage:end', () => (hint.hidden = false))                 // they let go
kit.on('engage:progress', (e) => drawRing(e.position, e.progress)) // 0..1 while the hand is held
```

While nobody is in control, gestures, interactions, swipes, recorded motions and stage hover stay silent. Frames still arrive (`kit.onFrame`, `kit.frame`), so overlays keep drawing the hands: `handOverlay` draws them faint and fills a ring around the palm while the hand is held. Recording (`kit.record`, `kit.recordMotion`) works either way.

| | |
| --- | --- |
| `engage: { gesture, holdMs, maxSpeed, releaseAfterMs }` | The pose that takes control (default `'open'`; a built-in or your own from `kit.gesture`), how long to hold it (600 ms), how still the palm must be (0.3 image heights per second), and how long without a hand before letting go (1500 ms). |
| `kit.engaged` | Whether hands are in control. Always `true` with engage mode off. |
| `kit.engage()` / `kit.disengage()` | Take or release control from code: a Start button, or your own release gesture (`kit.on('thumbs-down:start', () => kit.disengage())`). After letting go, a hand still showing the pose has to leave it and form it again. |
| `kit.setEngage(true \| false \| options)` | Turn engage mode on or off while running. |

`engage:start` and `engage:end` carry a `reason`: `'gesture'`, `'manual'` (your own call) or `'lost'` (no hand in view). `engage:progress` carries `progress`, `handedness` and the palm `position` in viewport space. In React: the provider's `engage` prop and `useEngaged()` (see below).

## three.js adapter (`airhands/three`)

| | |
| --- | --- |
| `createExplodedView(object, { parts, spread, separation, axis })` | Take an object apart by an `amount` of 0..1; the stage drives it from the two-fist gesture. See [Exploded view](#exploded-view-take-it-apart). |
| `createStage(kit, { camera, pickRadius, hover })` | **Several objects, hit-tested.** Gestures act on the object under the hand. See [Multiple objects](#multiple-objects-hit-testing). |
| `control(kit, object, { camera, translate, rotate, scale, roll, minScale, maxScale })` | One object that responds wherever the hands are. Returns `{ dispose() }`. |
| `handOverlay(kit, scene, { camera, depth, color })` | Draws the tracked hands in 3D. |
| `adaptivePixelRatio(renderer, { min, max, targetFps })` | Lowers/raises render resolution to hold the frame rate; `createQualityController` is the same logic without a renderer. |
| `loadModel(source, { look, size, center, loader, ... })` | Load a glTF/GLB, normalized and optionally holographic. See [Your own 3D models](#your-own-3d-models-gltf--glb). |
| `videoBackground(scene, video, { fit, mirror })` | Webcam video as the scene background (`'cover'` or `'stretch'`); returns `{ dispose() }`. |
| `createHologram(geometry, { color })` / `hologramMaterial()` | Fresnel + scanline hologram look. `glow(hologram, 0..1)` brightens it for hover/selected feedback. |
| `screenToWorld(camera, nx, ny, depth)` | Map a normalized hand position onto the plane `depth` units in front of the camera. |

### Multiple objects (hit-testing)

```ts
import { createStage, glow } from 'airhands/three'

const stage = createStage(kit, { camera })
stage.add(cube).add(sphere, { rotate: false })        // per-object options

stage.on('hover',   ({ object }) => /* object under the hand, or null */ highlight(object))
stage.on('select',  ({ object, interaction }) => glow(object, 1))   // 'grab' | 'rotate' | 'scale'
stage.on('release', ({ object }) => glow(object, 0))
stage.hovered   // object under a hand while nothing is held
stage.selected  // Set of objects currently held
```

- A gesture acts on the object under the hand **when it starts**, and stays locked to it until released, even if the hand slides over another object.
- The **nearest** object wins when several overlap. Registered groups are hit-tested through their child meshes; invisible objects are ignored.
- `pickRadius` (default `0.03` of the image width) is a forgiving "fat pointer": if the exact point misses, a ring around it is tested, so shaky hands and objects with holes still work. Use `0` for exact picking.
- Pinch-drag and hover test at the pinch point (thumb/index midpoint), fist-drag at the palm center. Two-hand scale tests between the hands, then under either hand.
- `stage.remove(obj)` / `stage.dispose()` release anything held. `hover: false` skips the per-frame hover raycast.
- A stage and `control()` can coexist, but don't register the same object with both.

### Push and pull (depth)

A webcam has no depth sensor, but your hand looks bigger when it is closer. While pinch-dragging, the stage can use that to move the object along your line of sight:

```ts
createStage(kit, { camera, depth: true })                       // for every object
stage.add(mesh, { depth: { gain: 1.5, invert: true } })         // or per object
control(kit, mesh, { camera, depth: true })                     // single object
<Interactive gestures={{ depth: true }}>…</Interactive>         // R3F
```

Hand toward the camera brings the object closer (it grows), hand back sends it away; it stays under your hand on screen. Options: `gain` (default 1: the object's distance changes as the hand's apparent size does), `deadZone` (0.1: ignore changes under 10%, since hands drift and tilt while dragging), `minFactor` / `maxFactor` (0.25 / 4: how much closer or farther than where it started), `invert`. Off by default. Without a stage, `grab:update` carries `depth` (size ratio since the grab began, smoothed) and `depthDelta` for your own use; `depthFactor` and `moveToDepth` are exported from `airhands/three`. A part pulled out of an exploded model gets the same behaviour.

Limits: apparent hand size also changes when you tilt or turn your hand, so a very twisting drag can nudge depth (the dead zone absorbs most of it). It is relative to the grab start, not an absolute distance.

### Throwing physics (inertia)

Let go of a fast drag and the object keeps going, slowing down, like a real thing would. Every movement can be switched on and tuned on its own:

```ts
createStage(kit, { camera, inertia: true })                     // slide, spin, twist, grow and push/pull, all with defaults
stage.add(mesh, { inertia: {
  translate: { friction: 2 },                                   // slides further (friction: speed *= exp(-friction * s))
  rotate:    { friction: 4, maxSpeed: 12 },                     // spins for less time, capped at 12 rad/s
  depth: false,                                                 // no throwing along the view axis
} })
control(kit, mesh, { camera, inertia: true })                   // single object
<Stage inertia> / <Interactive gestures={{ inertia: { rotate: false } }}>   // R3F
```

| Movement | Comes from | Defaults (`friction` / `maxSpeed` / `minSpeed`) |
| --- | --- | --- |
| `translate` | pinch-drag across the screen | 3 / 12 units/s / 0.2 |
| `rotate` | fist-drag (spin about the camera's up/right axes) | 2.5 / 25 rad/s / 0.4 |
| `roll` | two-hand twist | 3 / 20 rad/s / 0.4 |
| `scale` | two-hand spread | 4 / 3 (log scale per s) / 0.1 |
| `depth` | push/pull toward or away from the camera | 3 / 10 units/s / 0.2 |

The throw speed is how the object moved over the last `sampleMs` (default 120) before you let go, so a hand that pauses first doesn't throw. Catching a coasting object with a new grab stops it. Pulled-out parts of an exploded model inherit the options, and a thrown part that settles on its model snaps in. Events: `throw` and `settle`. Physics advances by `requestAnimationFrame` while something is coasting; with `autoUpdate: false` call `stage.update(dt)` from your loop (`<Stage>` already does, via `useFrame`). `stage.stopMotion(object?)` halts it; call it when you reset positions yourself. `stage.configure({ inertia: true })` changes it at runtime (a settings checkbox, say), for every object or just one (`stage.configure(options, object)`); it also covers `depth`, `translate`, `rotate`, `scale`, `roll`, `minScale` and `maxScale`. Off by default. The explode amount has no inertia.

### Coordinates

Hand coordinates map onto the **entire viewport**. Pass `presets: { scale: { aspect: () => camera.aspect } }` so two-hand roll/scale are geometrically correct. `control` assumes an unrotated parent chain.

Using another renderer? `airhands` core has no three.js dependency: the events carry normalized deltas you can apply to anything (DOM, canvas, Babylon).

## React Three Fiber (`airhands/r3f`)

```tsx
import { Canvas } from '@react-three/fiber'
import { AirHandsProvider, Stage, Interactive, Hologram, HandOverlay, useGesture } from 'airhands/r3f'

function App() {
  const video = useRef<HTMLVideoElement>(null)
  return (
    <AirHandsProvider video={video}>            {/* outside <Canvas>: starts the camera */}
      <Canvas camera={{ position: [0, 0, 5], fov: 50 }}>
        <Stage>                                {/* hit-testing for everything inside */}
          <Interactive position={[-1.5, 0, 0]} glow>
            <Hologram geometry={knot} color="#22d3ee" />
          </Interactive>
          <Interactive position={[1.5, 0, 0]} glow gestures={{ rotate: false }}>
            <mesh>...</mesh>                   {/* any meshes work */}
          </Interactive>
        </Stage>
        <HandOverlay />
      </Canvas>
      <video ref={video} hidden />
    </AirHandsProvider>
  )
}

useGesture('fist:start', () => reset())        // any component under the provider
```

| | |
| --- | --- |
| `<AirHandsProvider video source enabled onReady onError {...options}>` | Starts tracking and shares it. Takes every `AirHands.start` option (`presets`, `smoothing`, `camera`...). Put it **outside** `<Canvas>`. `enabled={false}` waits (e.g. for a Start button, so the camera prompt is user-initiated). Options are read when tracking starts; change `key` or toggle `enabled` to apply new ones (`view` and `engage` update live). |
| `useAirHands()` / `useAirHandsStatus()` | The `AirHands` instance (`null` while starting) / `{ status: 'idle' \| 'starting' \| 'ready' \| 'error', error }` for loading and permission UI. |
| `useEngaged()` | With the provider's `engage` prop: `true` while hands are in control, for "hold an open hand to start" hints. |
| `useGesture(event, cb)` | Subscribe to any gesture or interaction event (`'pinch:start'`, `'grab:update'`, `'*'`). Typed like `kit.on`; `cb` may close over fresh state. |
| `<Stage {...StageOptions}>` | Inside `<Canvas>`. Creates the hit-testing stage (`pickRadius`, `hover`, default `minScale`/`maxScale`...). Also keeps two-hand scale/roll aware of the viewport aspect ratio, so you don't pass `aspect`. |
| `<Interactive glow gestures onHoverChange onSelect onRelease {...groupProps}>` | A `<group>` that responds to gestures under the hand. `gestures` takes the per-object options (`{ translate, rotate, scale, roll, minScale, maxScale }`); it is one prop because `scale` already means the group's scale. `glow` brightens `<Hologram>`s on hover/held. The ref is the group. |
| `<Hologram geometry color edgeAngle ...>` | The hologram look for any geometry. |
| `<Model src look size ... onLoad onError>` / `useModel(src, options)` | Load and render a glTF/GLB (File, Blob, URL, bytes); frees it on unmount or when `src` changes. Group props (`position`...) apply. |
| `<AdaptiveQuality min max targetFps />` | Adaptive Canvas resolution, inside `<Canvas>`. |
| `<HandOverlay depth color engageFeedback>` | Glowing 3D hands. In engage mode they are faint until someone takes control, with a ring filling around the palm meanwhile (`engageFeedback={false}` turns that off). |
| `<VideoBackground video fit mirror>` | The webcam as the scene backdrop (inside `<Canvas>`). Pair with `<AirHandsProvider view={{ fit: 'cover' }}>`; changing the provider's `view` updates tracking live. |
| `useStage()` | The underlying `Stage` (`hovered`, `selected`, `on(...)`), for custom behavior. |

Works under `<React.StrictMode>`: the camera is opened once. `onHoverChange` follows `stage.hovered`: hover only applies while nothing is held, so it ends when a gesture grabs the object and returns on release if the hand is still over it.

## Your own gestures (record by example)

Teach the kit a hand pose by showing it. No landmark math.

```ts
import { fromTemplate } from 'airhands'

const template = await kit.record('peace')       // hold the pose and wobble it slightly for ~1.5 s
localStorage.setItem('peace', JSON.stringify(template))  // plain JSON: save it anywhere

kit.gesture('peace', fromTemplate(template))     // later, or in another app
kit.on('peace:start', () => explode())
```

- **What matches:** the hand's shape, not where it is: position, distance from the camera and in-plane tilt don't matter (`orientation: 'fixed'` keeps the tilt for "thumb up" vs "thumb down"). A pose recorded with one hand also matches the mirror image on the other hand.
- **Strictness comes from your recording:** the more you wobble while recording, the more variation it accepts. `tolerance` (default 1) loosens or tightens it. Confidence is 0..1 with the usual hysteresis (`enter` 0.7, `exit` 0.45, `minHoldMs`).
- **"Not this":** `const no = await kit.recordPoses()`, then `kit.record('point', { negatives: no })`. A hand that is closer to a "not this" pose than to the gesture scores 0.
- **Options of `kit.record`:** `hand` (`'any'` | `'Left'` | `'Right'`), `durationMs`, `waitMs`, `minSamples`, `maxSamples`, `signal` (cancel), `onProgress`.
- **Check overlap:** `templateSeparation(a, b)` is below 1 when two gestures can be confused.
- **React:** `useGestureRecorder()` (`record`, `recording`, `progress`, `waiting`, `cancel`) and `useCustomGesture(template)`, then `useGesture('peace:start', ...)`.
- **Try it:** `/diagnostics.html` has a recorder panel (name, countdown, record, "not this", copy/paste JSON, saved in localStorage).
- **Limits:** static poses only (for movement see [Motion gestures](#motion-gestures-swipes-and-recorded-movements)). A template is tied to the camera's aspect ratio it was recorded with. Don't record something very close to a built-in (`point` vs your own "one finger up"), both will fire.

## Motion gestures (swipes and recorded movements)

Poses are a hand shape; motions are a hand *moving*.

**Swipes are built in.** A quick sweep of a free hand fires `swipe:left | right | up | down` (and `swipe`), once per swipe:

```ts
kit.on('swipe:right', (e) => nextSlide())   // e.speed, e.distance, e.handedness
await AirHands.start({ video, presets: { swipe: { minSpeed: 2, minDistance: 0.5 } } })   // tune, or `swipe: false`
```

Directions are as the user sees them. A hand that is pinching or making a fist is dragging, not swiping (`ignoreWhile`). After a swipe the same hand is quiet for `cooldownMs` (600), so bringing your hand back doesn't fire the opposite swipe. Distances are in image heights and speeds in image heights per second. `e.speed` lets you scale a reaction to how hard the swipe was (the gesture lab spins the model faster for a faster swipe). To act on what a swipe went through, wherever it started: `stage.pickAlong(e.path)` returns the objects along the swipe's path (most-touched first), and `stage.pickAt({ x, y })` the object under one point. `e.from`, `e.to` and `e.path` are in viewport space.

**Record your own motion** (a wave, a circle, a check mark):

```ts
const wave = await kit.recordMotion('wave')      // perform it 3 times, pausing between (repeats: 3)
localStorage.setItem('wave', JSON.stringify(wave))

kit.motion('wave', wave)                         // start recognizing (returns a stop function)
kit.on('motion:wave', (e) => { /* e.confidence, e.duration, e.handedness */ })
```

- **How it works:** a *stroke* starts when your palm speeds up and ends when it pauses (~140 ms). The path is resampled to 32 points, centered and scaled, so size, position and speed don't matter, but direction does (a circle clockwise is not counterclockwise). More repetitions make it fit how you really do it; `kit.recordMotion('wave', { into: wave, repeats: 1 })` adds one.
- **Several motions:** the best match above `enter` (0.7) wins. Use distinct shapes; two similar motions can be confused.
- **React:** `useCustomMotion(template)`, then `useGesture('motion:wave', cb)` or `useGesture('swipe:left', cb)`.
- **Try it:** the gesture lab records motions and maps swipes and motions to actions; the solar system uses swipes for speed.
- **Limits:** one hand's palm path (no finger motion), one stroke at a time, and the end of a movement is only known after a short pause, so recognition fires about 0.3 s after you finish. Thresholds are untested on a real webcam. Swipes can fire by accident when you move a hand to start another gesture; raise `minSpeed` if so.

## Exploded view (take it apart)

**Which parts?** Models don't carry a standard "explodable" marker, so the SDK reads the hierarchy: it skips single-child wrapper nodes, takes the children where the model branches, and opens up any child that holds over half the meshes (a station hull next to loose panels). To choose yourself: `explode: { depth: 3 }` (a level of the hierarchy), `explode: { names: ['Engine', 'Wheel'] }` (nodes whose name contains these), or `explode: { parts: root => [...] }`. A model exported as one merged mesh has a single part and can't explode.

Hold up **two fists over an object and pull them apart**; its parts slide outward. Push the fists together to reassemble.

```ts
const stage = createStage(kit, { camera })
stage.add(model.object, { explode: true })        // opt in per object (or `explode: true` on the stage for all)
stage.explodedView(model.object)!.amount = 0.5    // or drive it yourself: 0 = assembled, 1 = fully exploded
```
```tsx
<Interactive gestures={{ explode: true }}><Model src={file} /></Interactive>
```

- **Parts come from the model's hierarchy.** By default `findParts` walks down any chain of single-child wrapper nodes (scene roots, armatures...) to the first node that branches and takes its children, counting only subtrees that contain a mesh (so edge lines, lights and empty groups are ignored). A model that is one mesh has a single part and can't be exploded. Choose parts yourself with `explode: { parts: (root) => [...] }`; `findParts` is exported if you want to build on it.
- **Parts keep their edge lines** with them under the hologram look (this is why `loadModel` does not merge meshes).
- **Options:** `spread` (how far parts travel relative to their distance from the center, default 1.5), `separation` (extra travel as a fraction of the model's size so central parts still separate, default 0.15), `axis: 'radial' | 'x' | 'y' | 'z'` (pull apart along one axis of the model instead).
- **It works in the model's own frame.** However you have moved, rotated or scaled the model, it explodes the same way.
- **The amount follows the fists.** It is the amount when the gesture started plus the fists' separation change, so there is no dead zone after overshooting, and the next gesture continues from wherever the model was left.
- **Sensitivity:** `presets: { explode: { range: 0.5 } }` is how far apart (as a fraction of the viewport width) the fists must move for a full explosion. `presets: { explode: false }` turns the gesture off.
- **Which object?** The one under the middle of the two fists, else under either fist; it stays locked until you let go (the stage emits `select` / `release` with `interaction: 'explode'`).
- `stage.explodedView(object)` returns the view (`parts`, `amount`, `reset()`), or `null` if the object didn't opt in or has fewer than 2 parts. The view is built on first use, and rebuilt if the object's parts change (e.g. a model finishes loading). `createExplodedView(object, options)` also works without a stage.
- **Without a stage,** listen to `explode:update` yourself and set `view.amount = base + e.amount`.
- **Caveats:** exploding moves node positions, so it can fight an animation clip that also drives those nodes; skinned meshes are best left alone. Removing an object from the stage leaves it in its current pose (call `view.reset()` first if you want it assembled).

### Pulling a part out

Once the model is taken apart (amount above 0.05), pinching a part pulls it out of the model: it becomes an object of its own (re-parented to the model's parent, same look and place), so you can move it (pinch), rotate it (one fist) and scale it (two pinches) without touching the rest, about its own middle. The rest of the model keeps exploding without it.

Drop it near its place (within `snap` of the model's size, default 0.12) or onto any piece of the model that is still there and it snaps back in, taking part in the explosion again; `snap: 0` turns that off. Pointing (or `view.reset()`) brings every pulled-out part home and undoes turns and scales. Removing the model from the stage returns its parts first. Stage events: `detach` and `attach` (`{ part, object }`); `select`/`release` report the part itself while it's out. Turn the whole thing off with `explode: { grabParts: false }`. The model needs a parent (be in the scene) for parts to be pulled out.

## Your own 3D models (glTF / GLB)

```ts
import { loadModel, createStage, glow } from 'airhands/three'

const model = await loadModel(file, { look: 'hologram' })   // File, Blob, URL string, ArrayBuffer or typed array
scene.add(model.object)
stage.add(model.object)                                      // pinch / fist / two-hand work on it like anything else
```

```tsx
<Interactive glow>
  <Model src={file} look="hologram" />                       {/* or a URL; renders once loaded, frees it on unmount */}
</Interactive>
```

- **Any model lands at a usable size.** It is centered and scaled so its largest dimension is `size` world units (default 1.5), inside an inner node, so `model.object` itself starts with an identity transform and is yours to move. `center: 'bottom'` rests it on y = 0; `size: false` / `center: false` keep the authored values.
- **`look`:** `'original'` keeps the model's materials (give the scene lights or an environment map, or PBR materials render dark). `'hologram'` re-skins every static mesh with one shared hologram material plus edge lines (`color`, `edges`, `edgeAngle`, `edgeOpacity`), so `glow(model.object, 0..1)` lights the whole model. Skinned and instanced meshes keep their original material (the hologram shader would freeze them in their bind pose); you get a `warnings` entry and a `console.warn`.
- **Result:** `{ object, gltf, animations, bounds, stats: { meshes, triangles }, warnings, dispose() }`. Drive `animations` with your own `THREE.AnimationMixer`. Call `dispose()` when you remove the model (`<Model>` does it for you).
- **Compressed models** (Draco, KTX2, Meshopt): build your own `GLTFLoader` with the decoders attached and pass it as `loader`. They are not bundled, to keep airhands small. `onProgress` and `signal` (AbortSignal) are supported for URLs.
- **What airhands does not do:** file pickers, upload or hosting. Give it a `File` from `<input type="file">` or a drop event, or any URL you serve.
- **`.gltf` with external files** (separate `.bin` / textures) can only load from a URL, since a lone `File` can't resolve its siblings; prefer a single `.glb`.
- **Hit-testing** is per triangle up to 100,000 triangles per object, then per mesh bounding box (see [Performance](#performance)); check `model.stats.triangles`. For exact picking on very heavy meshes, accelerate raycasting with [`three-mesh-bvh`](https://github.com/gkjohnson/three-mesh-bvh).

## Performance

Holographic scenes are mostly **GPU-bound**: the hologram look is transparent and additive, so overlapping layers (and every back face, since it is double-sided) are shaded repeatedly, and a Retina canvas has up to 4x the pixels. What helps, in order:

1. **Adaptive resolution** (on by default in the demos): `adaptivePixelRatio(renderer)` lowers the pixel ratio when the frame rate sags and raises it again when there is room, without oscillating. In R3F: `<AdaptiveQuality />` inside `<Canvas>`. Tunables: `min`, `max`, `targetFps` (default 50).
2. **Keep an eye on the numbers.** `renderer.info.render.calls` / `.triangles` show draw calls and triangles per frame (the demo prints them next to the frame rate). Every mesh is a draw call, and edge lines double that. `loadModel` reports `stats.triangles`.
3. **Edge lines are skipped on dense models by default.** `loadModel(..., { look: 'hologram' })` draws edges only for models of up to 20,000 triangles (`edges: true` forces them). Edges cost load time and a draw call per mesh.
4. **Picking is cheap but scales with triangles.** Hover is re-checked at most every 33 ms (`hoverIntervalMs`), and objects over 100,000 triangles are hit-tested by per-mesh bounding boxes instead of per triangle (`boundsAbove`; or `hit: 'mesh' | 'bounds'` per object). Measured on a laptop-class CPU in Node: about 1.6 ms per hand per hover check for one 74k-triangle mesh with exact picking, under 0.1 ms with many small parts or bounds picking.
5. **Camera resolution.** The tracker also runs on the GPU. 640x480 is plenty for hands; only ask for 1280x720 if the video is your backdrop.
6. **Decimate heavy models** before shipping them (glTF-Transform, Blender); a hand-controlled demo rarely needs more than ~50k triangles per model.
7. **Free what you remove.** `model.dispose()` (or unmounting `<Model>`) releases geometries, materials and textures.

### Removing objects with a gesture

airhands gives you the events; you decide the gesture. A reliable one is dragging the object onto a "bin":

```ts
let overBin = false
kit.on('grab:update', (e) => (overBin = pointInside(binElement, e.position)))   // positions are viewport-space 0..1
stage.on('release', ({ object, interaction }) => {
  if (interaction === 'grab' && overBin) {
    scene.remove(object); stage.remove(object); model.dispose()
  }
})
```

In R3F, render the object conditionally (`models.filter(...)`); `<Model>` frees itself on unmount. See `apps/demo` for the complete version (bin that appears while you hold a removable model and lights up when you are over it).

## Camera, video background and reach

### Choosing the camera

```ts
import { listCameras } from 'airhands'

const cams = await listCameras()      // [{ deviceId, label }]; labels are blank until camera permission was granted once
await AirHands.start({
  video,
  camera: { deviceId: cams[1]?.deviceId, width: 1280, height: 720, frameRate: 30 },   // or facingMode: 'environment'
})
```

`deviceId` wins over `facingMode` and must exist (it fails loudly if the camera is unplugged). The default is the front camera at 640x480; use 1280x720 when the video is your backdrop. To switch cameras, restart (change the provider `key`, or toggle `enabled`).

### AR: your camera as the backdrop

```ts
const kit = await AirHands.start({ video, camera: { width: 1280, height: 720 }, view: { fit: 'cover' } })
const bg = videoBackground(scene, video)       // from 'airhands/three'; bg.dispose() to remove
```

```tsx
<AirHandsProvider video={video} view={{ fit: 'cover' }}>
  <Canvas><VideoBackground video={video} /> ...</Canvas>
</AirHandsProvider>
```

A `cover`-fit video in a wide window is cropped, so hand positions must go through the same crop or hands and objects drift apart. `view: { fit: 'cover' }` does exactly that, and `videoBackground` uses the matching texture crop (a test checks the two agree across aspect ratios). `videoBackground` follows resizes on its own; it mirrors the video by default to match the mirrored hand coordinates. Prefer plain CSS? Put a mirrored `<video style="object-fit: cover; transform: scaleX(-1)">` behind a transparent canvas (`alpha: true`): `fit: 'cover'` is the same mapping.

### View options and reach

```ts
view: {
  fit: 'stretch' | 'cover' | 'contain',   // how the camera image sits in the viewport (default 'stretch')
  aspect: () => camera.aspect,            // viewport width/height; function re-read every frame (R3F: automatic)
  imageAspect: 4 / 3,                     // only for sources that don't report their image size
  zone: 0.7,                              // "reach": the middle 70% of the camera image maps to the whole screen
}
kit.setView({ zone: 0.6 })                // change at runtime; kit.view reads it
```

- **Everything you receive is in viewport space** (frames, `onFrame`, event positions, `hand` on gesture events), while **gestures are always classified on the raw camera image**, so a view never changes which gestures fire.
- **Reach** (`zone`) means smaller hand movements cross the screen, which is much easier on the arm. It amplifies motion, so use it when the camera video is *not* shown aligned behind the scene (e.g. a small picture-in-picture). With a video backdrop keep it at 1, or the hand would no longer sit over its own image.
- With a `view`, the two-hand scale/roll default to the viewport aspect automatically.

## Testing without a camera

```ts
import { AirHands } from 'airhands'
import { MockSource, makeFrame, makeHand } from 'airhands/testing'

const source = new MockSource()
const kit = await AirHands.start({ source, smoothing: false })
source.push(makeFrame(0, makeHand('pinch')))     // poses: open | fist | pinch | point
```

## Options

```ts
AirHands.start({
  video,                                  // <video> to attach the webcam to (optional)
  camera: { deviceId, facingMode, width, height, frameRate, mirror: true, numHands: 2, wasmPath, modelPath, minConfidence: 0.5, delegate: 'GPU' },
  view: { fit, aspect, zone },            // see "Camera, video background and reach" (default: image stretched over the viewport)
  source,                                 // custom InputSource (mock, recording...), replaces the camera
  smoothing: { minCutoff: 1.2, beta: 12 }, // One Euro filter, or false
  builtins: true,                         // pinch/fist/open/point
  presets: true,                          // grab/rotate/scale, or false, or per-preset options
  stabilizeHandedness: true,              // keep each hand's Left/Right label steady (see below), or false
  engage: false,                          // true or options: hands act only after someone takes control (see "Engage mode")
  plugins: [],
  lostGraceMs: 150,                       // keep gestures alive through tracking dropouts
})
```

Handedness is the user's physical hand (`'Left'` / `'Right'`). Coordinates are mirrored to match a selfie-style display.

## Self-hosting the model

By default the WASM runtime loads from jsDelivr and the model from Google's storage. To serve them yourself, copy `node_modules/@mediapipe/tasks-vision/wasm` and the [hand_landmarker.task](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) model to your host and pass `camera: { wasmPath, modelPath }`.

## Browser support

Needs `getUserMedia`, WebAssembly and WebGL, over HTTPS or `localhost`.

| Browser | Status |
| --- | --- |
| Firefox (desktop) | Tested (macOS, built-in camera). |
| Chrome / Edge (desktop) | Expected to work; not yet tested by the maintainers. |
| Safari (macOS / iOS) | Not tested. MediaPipe's GPU path can be unavailable on some versions; airhands falls back to the CPU automatically (slower). |
| Mobile browsers | Not tested. Works in principle with `camera: { facingMode: 'user' }`; frame rate and gesture thresholds will differ. |

Hand detection runs once per camera frame (`requestVideoFrameCallback`, with a fallback where it is missing), so expect about 30 detections per second from a typical webcam. If you try a browser or device from this table, please report what you saw.

## Privacy and network requests

- **Your video never leaves the browser.** Frames are processed locally by MediaPipe (WebAssembly). airhands has no telemetry and sends nothing about you or your video anywhere.
- **What is downloaded.** On the first `AirHands.start()` the browser fetches the MediaPipe **WASM runtime** from `cdn.jsdelivr.net` and the **hand model** from `storage.googleapis.com` (about 10 MB together). Those two requests reveal the visitor's IP address to those hosts, like any CDN request. To avoid them, [self-host both](#self-hosting-the-model).
- **Camera permission** is requested by the browser when tracking starts. Start tracking from a user action (a button) so the prompt is expected, and stop the camera with `kit.stop()` when you are done.
- **Stored data.** The library stores nothing. (The example app keeps recorded gestures in `localStorage` on the visitor's own machine.)

## Troubleshooting

- **The camera never starts / permission is denied.** Camera access requires HTTPS or `localhost`, and permission granted in the browser. Check the browser's site settings and that no other app holds the camera.
- **Hands are not detected.** Face the camera in decent, even light with the hand fully in view; avoid a bright window behind you. `camera: { minConfidence: 0.4 }` makes detection more permissive. The example app's `/hardening.html` page measures dropouts for your setup.
- **A gesture flickers or misfires.** Open `/diagnostics.html` in the example app to see each gesture's live confidence against its thresholds, then adjust with `kit.gesture(name, classify, { enter, exit, minHoldMs })`.
- **Left and right hands get swapped, or a held gesture drops for a frame.** Keep `stabilizeHandedness` on (the default); see [Steady hand labels](#steady-hand-labels).
- **Low frame rate.** Use `adaptivePixelRatio(renderer)` from `airhands/three`, lower the camera resolution (`camera: { width: 640, height: 480 }`), and see [Performance](#performance). Hand detection itself is capped by the camera's frame rate.
- **`WASM`/model fails to load (offline, a corporate firewall, a strict Content-Security-Policy).** Self-host the files and pass `camera: { wasmPath, modelPath }`; a strict Content-Security-Policy must allow those origins (and WebAssembly, `'wasm-unsafe-eval'`); check the browser console for the blocked directive.
- **Hands and objects do not line up.** Pass `view: { aspect: () => camera.aspect }` (and `fit: 'cover'` with a video backdrop); see [Camera, video background and reach](#camera-video-background-and-reach).
- **Works in development, double camera prompt in React.** `<AirHandsProvider>` starts tracking once even under StrictMode; if you call `AirHands.start` yourself in an effect, stop it in the cleanup.
- **Server-side rendering (Next.js, Remix).** The core can be imported on the server; call `AirHands.start` and render `airhands/r3f` components only on the client (a `'use client'` component, or a dynamic import with SSR disabled).

## Steady hand labels

Hand trackers sometimes call one hand "Left" for a frame and "Right" the next, or name both hands the same. Everything is keyed by hand, so a flip would end a held gesture and restart the smoothing. By default the kit keeps each hand's label steady by continuity: a hand near where a labelled hand just was keeps its label, two hands with one name are told apart by side, and only a detector that keeps disagreeing for ~12 frames wins. A hand that appears somewhere new, or after a 300 ms gap, takes the detector's label. A third hand is ignored. Turn it off with `stabilizeHandedness: false`, or tune it (`{ maxJump, maxGapMs, trustAfter }`).

## Known limits

- Tracks at most two hands, one per label (Left/Right). If the tracker names both hands the same, they are told apart by side (see *Steady hand labels*); a third hand is ignored.
- An "OK sign" pinch can also register partly as `open`; disambiguate in your handler or redefine a gesture.
- Gesture thresholds are tuned for a front webcam at arm's length at 4:3; use `camera: { minConfidence }` and `kit.gesture(...)` to adapt.
- Hit-testing raycasts against meshes only (not lines or points), and uses the camera you pass in; it assumes the scene is rendered full-viewport.
- Early software (0.x): the API may still change. Swipe, motion, push/pull and throw defaults were tuned on one webcam, and the engage mode defaults have not been tried on a real webcam yet; expect to adjust them (every one is an option). Not yet: WebXR / headsets, finger-level motion gestures, and depth from anything but apparent hand size.

## Contributing

Issues and pull requests are welcome; see the repository's `CONTRIBUTING.md`. Security reports: see `SECURITY.md`. Release history is in [`CHANGELOG.md`](CHANGELOG.md); third-party software and data are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## License

MIT
