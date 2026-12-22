import { Emitter } from './emitter'
import { HandSmoother, type OneEuroOptions } from './filter/one-euro'
import { BUILTIN_GESTURES, GestureEngine, type GestureDefinition, type GestureEvent, type GesturePhase } from './gestures/engine'
import type { Classifier } from './gestures/classifiers'
import { EngageController, type EngageOptions, type PoseCheck } from './gestures/engage'
import { buildTemplate, type PoseTemplate } from './gestures/pose'
import { capturePoses, type RecordOptions } from './gestures/record'
import { buildMotionTemplate, motionConfidence, StrokeTracker, type MotionTemplate } from './gestures/motion'
import { captureMotions, type RecordMotionOptions } from './gestures/record-motion'
import { palmCenter } from './interactions/geometry'
import { swipePlugin, type SwipeOptions } from './interactions/swipe'
import { explodePlugin, type ExplodeOptions } from './interactions/explode'
import { grabPlugin, type GrabOptions } from './interactions/grab'
import { rotatePlugin, type RotateOptions } from './interactions/rotate'
import { scalePlugin, type ScaleOptions } from './interactions/scale'
import type {
  EngageEvent,
  EngageProgressEvent,
  ExplodeEvent,
  GrabEvent,
  InteractionEvent,
  MotionEvent,
  RotateEvent,
  ScaleEvent,
  SwipeDirection,
  SwipeEvent,
} from './interactions/types'
import { CameraSource, type CameraSourceOptions } from './input/camera'
import { HandednessStabilizer, type StabilizeOptions } from './input/stabilize'
import type { Plugin } from './plugin'
import type { Frame, Handedness, InputSource } from './types'
import { createViewMapper, type ViewMapper, type ViewOptions } from './view'

/** Everything `on('*')` can deliver. Gesture events have a `gesture` field; interactions have `type`. */
export type AirHandsEvent = GestureEvent | InteractionEvent | SwipeEvent | MotionEvent | EngageEvent | EngageProgressEvent

export interface PresetOptions {
  /** One-hand pinch-drag. `false` to leave it out. */
  grab?: boolean | GrabOptions
  /** One-hand fist-drag rotation. */
  rotate?: false | RotateOptions
  /** Two-hand pinch scale/roll. */
  scale?: false | ScaleOptions
  /** Two-fist pull-apart for exploded views. Only produces events; `createStage` acts on them. */
  explode?: false | ExplodeOptions
  /** Quick sweeps of a free hand (`swipe:left|right|up|down`). Only produces events. */
  swipe?: false | SwipeOptions
}

export interface AirHandsOptions {
  /** Provide your own source (mock, recording, ...). Overrides `video`/`camera`. */
  source?: InputSource
  /** Shortcut for `camera: { video }`. */
  video?: HTMLVideoElement
  camera?: CameraSourceOptions
  /**
   * Keep each hand's Left/Right label steady (the tracker sometimes flips it for a frame, or names both
   * hands the same). `false` to use the labels as reported. Default on.
   */
  stabilizeHandedness?: boolean | StabilizeOptions
  /** One Euro filter settings, or `false` to disable smoothing. */
  smoothing?: OneEuroOptions | false
  /** Register pinch/fist/open/point. Default true. */
  builtins?: boolean
  lostGraceMs?: number
  /** Built-in grab/rotate/scale interactions. `true` (default), `false` for none, or per-preset options. */
  presets?: boolean | PresetOptions
  /** Extra plugins to install. */
  plugins?: Plugin[]
  /**
   * How the camera image maps onto your viewport (fit, reach). Gestures are always classified on
   * the raw image; everything you receive (frames, event positions, interactions) is in viewport
   * space. Default: the image is stretched over the viewport. Change later with `kit.setView`.
   */
  view?: ViewOptions
  /**
   * Engage mode: hands act only after someone takes control, by holding an open hand still (by default)
   * for a moment, and let go once no hand has been in view for a while. Until then gestures,
   * interactions, swipes and motions stay silent, while frames keep arriving so an overlay can still
   * draw the hands. `true` for the defaults, or options. Default off. Change later with `kit.setEngage`.
   */
  engage?: boolean | EngageOptions
}

export type GestureOptions = Omit<GestureDefinition, 'name' | 'classify'>

interface PluginEntry {
  plugin: Plugin
  uninstall: (() => void) | undefined
}

/** Entry point: wires an input source through smoothing into gestures and interactions. */
export class AirHands {
  readonly engine: GestureEngine
  private bus = new Emitter<unknown>()
  private frames = new Emitter<Frame>()
  private imageFrames = new Emitter<Frame>()
  private motions = new Map<string, { template: MotionTemplate; enter: number }>()
  private strokes: StrokeTracker | null = null
  private smoother: HandSmoother | null
  private stabilizer: HandednessStabilizer | null
  private unsubscribe: (() => void) | null = null
  private latest: Frame = { timestamp: 0, hands: [] }
  private plugins = new Map<string, PluginEntry>()
  private disabledPlugins = new Map<string, Plugin>()
  private viewOptions: ViewOptions
  private mapper: ViewMapper
  private imageSize: Frame['size']
  private engagement: EngageController | null = null

  private constructor(
    private source: InputSource,
    options: AirHandsOptions,
  ) {
    this.engine = new GestureEngine({ builtins: options.builtins, lostGraceMs: options.lostGraceMs })
    this.smoother = options.smoothing === false ? null : new HandSmoother(options.smoothing)
    this.stabilizer = options.stabilizeHandedness === false ? null : new HandednessStabilizer(typeof options.stabilizeHandedness === 'object' ? options.stabilizeHandedness : undefined)
    this.viewOptions = { ...options.view }
    this.mapper = createViewMapper(this.viewOptions)
    // Gesture events carry the hand in viewport space, like every other frame you receive.
    this.engine.on('*', (e) =>
      this.bus.emit(`${e.gesture}:${e.phase}`, this.mapper.identity ? e : { ...e, hand: this.mapper.mapHand(e.hand, this.imageSize) }),
    )
    if (options.engage) this.engagement = this.createEngagement(options.engage === true ? {} : options.engage, false)
  }

  static async start(options: AirHandsOptions = {}): Promise<AirHands> {
    const source = options.source ?? new CameraSource({ ...options.camera, video: options.video ?? options.camera?.video })
    const kit = new AirHands(source, options)

    const presets = options.presets ?? true
    if (presets !== false) {
      const p: PresetOptions = presets === true ? {} : presets
      if (p.grab !== false) kit.use(grabPlugin(p.grab === true ? undefined : p.grab))
      if (p.rotate !== false) kit.use(rotatePlugin(p.rotate))
      if (p.scale !== false) {
        // In viewport space, two-hand scale/roll must measure with the viewport's aspect ratio.
        const scale = options.view && p.scale?.aspect === undefined ? { ...p.scale, aspect: () => kit.viewAspect() } : p.scale
        kit.use(scalePlugin(scale))
      }
      if (p.swipe !== false) kit.use(swipePlugin(p.swipe))
      if (p.explode !== false) {
        const explode = options.view && p.explode?.aspect === undefined ? { ...p.explode, aspect: () => kit.viewAspect() } : p.explode
        kit.use(explodePlugin(explode))
      }
    }
    for (const plugin of options.plugins ?? []) kit.use(plugin)

    kit.unsubscribe = source.onFrame((f) => kit.handleFrame(f))
    await source.start()
    return kit
  }

  /**
   * Listen to events. Interactions: `'grab:start|update|end'`, `'rotate:...'`, `'scale:...'`, `'explode:...'`.
   * Gestures: `'pinch:start'`, `'fist:end'`, ... Everything: `'*'`.
   */
  on(event: `grab:${GesturePhase}`, cb: (e: GrabEvent) => void): () => void
  on(event: `rotate:${GesturePhase}`, cb: (e: RotateEvent) => void): () => void
  on(event: `scale:${GesturePhase}`, cb: (e: ScaleEvent) => void): () => void
  on(event: `explode:${GesturePhase}`, cb: (e: ExplodeEvent) => void): () => void
  on(event: 'swipe' | `swipe:${SwipeDirection}`, cb: (e: SwipeEvent) => void): () => void
  on(event: 'motion' | `motion:${string}`, cb: (e: MotionEvent) => void): () => void
  on(event: 'engage:start' | 'engage:end', cb: (e: EngageEvent) => void): () => void
  on(event: 'engage:progress', cb: (e: EngageProgressEvent) => void): () => void
  on(event: '*', cb: (e: AirHandsEvent) => void): () => void
  on(event: string, cb: (e: GestureEvent) => void): () => void
  on(event: string, cb: (e: never) => void): () => void {
    return this.bus.on(event, cb as (e: unknown) => void)
  }

  off(event: string, cb: (e: never) => void): void {
    this.bus.off(event, cb as (e: unknown) => void)
  }

  /** Publish an event to listeners. For plugins that produce their own events. */
  emit(event: string, payload: unknown): void {
    this.bus.emit(event, payload)
  }

  /** The current view options (a copy). */
  get view(): ViewOptions {
    return { ...this.viewOptions }
  }

  /** Change how the camera image maps onto the viewport, e.g. `kit.setView({ fit: 'cover' })` or `{ zone: 0.7 }`. */
  setView(patch: ViewOptions): this {
    this.viewOptions = { ...this.viewOptions, ...patch }
    this.mapper = createViewMapper(this.viewOptions)
    return this
  }

  /** Map a point from normalized camera-image space to viewport space (through `fit`/`zone`). */
  toViewport<T extends { x: number; y: number }>(p: T): T {
    return this.mapper.mapPoint(p, this.imageSize)
  }

  /** The viewport aspect ratio currently used for view mapping. */
  viewAspect(): number {
    return this.mapper.viewAspect()
  }

  /** Subscribe to every smoothed frame, in viewport space (for overlays and interactions). */
  onFrame(cb: (frame: Frame) => void): () => void {
    return this.frames.on('frame', cb)
  }

  /**
   * Subscribe to every smoothed frame in raw camera-image space, where gestures are classified
   * (landmarks normalized to the camera image, not the viewport). For recording and tuning.
   */
  onImageFrame(cb: (frame: Frame) => void): () => void {
    return this.imageFrames.on('frame', cb)
  }

  /**
   * Record a custom gesture by example: hold the pose in front of the camera and wobble a little.
   * Resolves with a template (plain JSON, save it anywhere) once about 1.5 s of the pose was seen.
   *
   *     const template = await kit.record('peace')
   *     kit.gesture('peace', fromTemplate(template))
   *     kit.on('peace:start', () => ...)
   *
   * Pass `negatives` (from `kit.recordPoses`) to teach it what must NOT match.
   */
  async record(name: string, options: RecordOptions & { negatives?: number[][] } = {}): Promise<PoseTemplate> {
    const samples = await this.recordPoses(options)
    return buildTemplate(name, samples, options.negatives ?? [], { orientation: options.orientation, aspect: options.aspect ?? this.imageAspect(), tolerance: options.tolerance })
  }

  /** The raw poses behind `record`, e.g. to record "not this" examples for `negatives`. */
  recordPoses(options: RecordOptions = {}): Promise<number[][]> {
    return capturePoses((cb) => this.onImageFrame(cb), options)
  }

  /** Width / height of the camera image, once the source has reported it. */
  imageAspect(): number | undefined {
    return this.imageSize ? this.imageSize.width / this.imageSize.height : undefined
  }

  /**
   * Record a motion by example (a wave, a circle, a check mark): perform it a few times (default 3),
   * pausing between repetitions. Resolves with a template (plain JSON). Pass `into` to add the
   * repetitions to a template you recorded before.
   *
   *     const wave = await kit.recordMotion('wave')
   *     kit.motion('wave', wave)
   *     kit.on('motion:wave', () => ...)
   */
  async recordMotion(name: string, options: RecordMotionOptions & { into?: MotionTemplate; tolerance?: number } = {}): Promise<MotionTemplate> {
    const { shapes, aspect } = await captureMotions((cb) => this.onImageFrame(cb), { ...options, aspect: options.aspect ?? options.into?.aspect ?? this.imageAspect() })
    return buildMotionTemplate(name, [...(options.into?.samples ?? []), ...shapes], { aspect, tolerance: options.tolerance })
  }

  /**
   * Start recognizing a recorded motion. When the hand makes a movement (it speeds up, then pauses)
   * that matches the template at `enter` confidence or better, `motion:<name>` fires once. Returns a function that stops it.
   */
  motion(name: string, template: MotionTemplate, { enter = 0.7 }: { enter?: number } = {}): () => void {
    motionConfidence(template, [{ x: 0, y: 0 }, { x: 1, y: 1 }]) // validates the template
    this.motions.set(name, { template, enter })
    this.strokes ??= new StrokeTracker((stroke, key) => {
      const aspect = this.imageAspect() ?? 4 / 3
      let best: { name: string; confidence: number } | null = null
      for (const [n, m] of this.motions) {
        const scale = m.template.aspect / aspect
        const confidence = motionConfidence(m.template, stroke.points.map((p) => ({ x: p.x * scale, y: p.y })))
        if (confidence >= m.enter && (!best || confidence > best.confidence)) best = { name: n, confidence }
      }
      if (!best) return
      const e: MotionEvent = { type: 'motion', phase: 'start', name: best.name, confidence: best.confidence, handedness: key as Handedness, timestamp: stroke.points[stroke.points.length - 1]!.t, duration: stroke.duration }
      this.bus.emit(`motion:${best.name}`, e)
      this.bus.emit('motion', e)
    })
    return () => void this.motions.delete(name)
  }

  removeMotion(name: string): void {
    this.motions.delete(name)
  }

  /**
   * Define a custom gesture, or override a built-in one by reusing its name.
   * `classify` returns a confidence in [0,1].
   */
  gesture(name: string, classify: Classifier, options: GestureOptions = {}): this {
    this.engine.define({ name, classify, ...options })
    return this
  }

  /** Install a plugin. A plugin with the same name replaces the existing one. */
  use(plugin: Plugin): this {
    this.plugins.get(plugin.name)?.uninstall?.()
    this.disabledPlugins.delete(plugin.name)
    const uninstall = plugin.install(this) || undefined
    this.plugins.set(plugin.name, { plugin, uninstall })
    return this
  }

  /**
   * Turn off a plugin/preset (`'grab'`, `'rotate'`, `'scale'`, ...) or a gesture
   * (`'pinch'`, `'fist'`, ...). Active interactions end cleanly.
   */
  disable(name: string): this {
    const entry = this.plugins.get(name)
    if (entry) {
      entry.uninstall?.()
      this.plugins.delete(name)
      this.disabledPlugins.set(name, entry.plugin)
    } else {
      this.engine.remove(name)
    }
    return this
  }

  /** Undo `disable`: reinstall a plugin, or restore a built-in gesture. */
  enable(name: string): this {
    const plugin = this.disabledPlugins.get(name)
    if (plugin) return this.use(plugin)
    const builtin = BUILTIN_GESTURES.find((g) => g.name === name)
    if (builtin && !this.engine.has(name)) this.engine.define(builtin)
    return this
  }

  isActive(name: string, handedness?: Handedness): boolean {
    return this.engine.isActive(name, handedness)
  }

  /**
   * Whether hands control the scene right now. Always `true` unless engage mode is on (the `engage`
   * option); then `false` until someone holds the wake gesture, and again after they let go.
   * Frames keep arriving either way, so a plugin that reads frames directly should check this.
   */
  get engaged(): boolean {
    return this.engagement?.engaged ?? true
  }

  /** Engage mode: take control without the wake gesture, e.g. from a Start button. */
  engage(): this {
    this.engagement?.set(true, 'manual', this.latest.timestamp, this.latest.hands.length > 0)
    return this
  }

  /**
   * Engage mode: let go now. Gestures and interactions in progress end; a hand still showing the wake
   * gesture has to leave it and form it again to take control back.
   */
  disengage(): this {
    this.engagement?.set(false, 'manual', this.latest.timestamp, this.latest.hands.length > 0)
    return this
  }

  /**
   * Turn engage mode on (`true` or options) or off (`false`) while running. Turning it on leaves the
   * hands disengaged until the wake gesture; turning it off gives them control. Passing new options
   * while it is on keeps whoever is engaged.
   */
  setEngage(options: boolean | EngageOptions): this {
    const t = this.latest.timestamp
    if (options === false) {
      const was = this.engagement
      this.engagement = null
      if (was && !was.engaged) this.onEngage({ type: 'engage', phase: 'start', timestamp: t, reason: 'manual' })
      return this
    }
    const o = options === true ? {} : options
    if (this.engagement) {
      this.engagement.configure(o)
      return this
    }
    // Hands had control while the mode was off: start engaged, then let go like any other release.
    const engagement = this.createEngagement(o, true)
    this.engagement = engagement
    engagement.set(false, 'manual', t, this.latest.hands.length > 0)
    return this
  }

  /** Latest smoothed frame, in viewport space. */
  get frame(): Frame {
    return this.latest
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.source.stop()
    this.engine.reset(this.latest.timestamp)
    for (const entry of this.plugins.values()) entry.uninstall?.()
    this.plugins.clear()
    this.smoother?.reset()
    this.stabilizer?.reset()
  }

  private trackMotion(frame: Frame): void {
    const tracker = this.strokes!
    const aspect = frame.size ? frame.size.width / frame.size.height : (this.imageAspect() ?? 4 / 3)
    const present = new Set<string>()
    for (const h of frame.hands) {
      present.add(h.handedness)
      const c = palmCenter(h)
      tracker.feed(h.handedness, c.x * aspect, c.y, frame.timestamp)
    }
    for (const key of tracker.keys()) if (!present.has(key)) tracker.lost(key)
  }

  private createEngagement(options: EngageOptions, engaged: boolean): EngageController {
    // The wake gesture is looked up on every frame, so redefining it (or recording it later) applies at
    // once. A built-in still works as the wake gesture after `kit.disable()` removed its events.
    const lookup = (name: string): PoseCheck | undefined => {
      const def = this.engine.definition(name) ?? BUILTIN_GESTURES.find((g) => g.name === name)
      return def && { classify: def.classify, enter: def.enter ?? 0.7, exit: def.exit ?? 0.45 }
    }
    return new EngageController(options, lookup, (e) => this.onEngage(e), engaged)
  }

  private onEngage(e: EngageEvent | EngageProgressEvent): void {
    if (e.phase === 'update') return this.bus.emit('engage:progress', { ...e, position: this.toViewport(e.position) })
    if (e.phase === 'end') {
      // Whatever was held ends now (interactions see it on the next frame), and half-finished movements are dropped.
      this.engine.reset(e.timestamp)
      this.strokes?.clear()
    }
    this.bus.emit(`engage:${e.phase}`, e)
  }

  private handleFrame(input: Frame): void {
    const raw = this.stabilizer ? this.stabilizer.process(input) : input
    const image = this.smoother ? this.smoother.smooth(raw) : raw
    this.imageSize = image.size
    // Engage mode decides first, so this frame's gestures already follow it.
    this.engagement?.update(image, this.imageAspect() ?? 4 / 3)
    this.imageFrames.emit('frame', image)
    if (this.engaged) {
      if (this.motions.size > 0) this.trackMotion(image)
      this.engine.process(image) // classify on the raw image, where thresholds were tuned
    }
    const frame = this.mapper.mapFrame(image)
    this.latest = frame
    this.frames.emit('frame', frame)
  }
}
