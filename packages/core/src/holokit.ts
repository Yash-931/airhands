import { Emitter } from './emitter'
import { HandSmoother, type OneEuroOptions } from './filter/one-euro'
import { BUILTIN_GESTURES, GestureEngine, type GestureDefinition, type GestureEvent, type GesturePhase } from './gestures/engine'
import type { Classifier } from './gestures/classifiers'
import { grabPlugin } from './interactions/grab'
import { rotatePlugin, type RotateOptions } from './interactions/rotate'
import { scalePlugin, type ScaleOptions } from './interactions/scale'
import type { GrabEvent, InteractionEvent, RotateEvent, ScaleEvent } from './interactions/types'
import { CameraSource, type CameraSourceOptions } from './input/camera'
import type { Plugin } from './plugin'
import type { Frame, Handedness, InputSource } from './types'

/** Everything `on('*')` can deliver. Gesture events have a `gesture` field; interactions have `type`. */
export type HolokitEvent = GestureEvent | InteractionEvent

export interface PresetOptions {
  /** One-hand pinch-drag. `false` to leave it out. */
  grab?: boolean
  /** One-hand fist-drag rotation. */
  rotate?: false | RotateOptions
  /** Two-hand pinch scale/roll. */
  scale?: false | ScaleOptions
}

export interface HolokitOptions {
  /** Provide your own source (mock, recording, ...). Overrides `video`/`camera`. */
  source?: InputSource
  /** Shortcut for `camera: { video }`. */
  video?: HTMLVideoElement
  camera?: CameraSourceOptions
  /** One Euro filter settings, or `false` to disable smoothing. */
  smoothing?: OneEuroOptions | false
  /** Register pinch/fist/open/point. Default true. */
  builtins?: boolean
  lostGraceMs?: number
  /** Built-in grab/rotate/scale interactions. `true` (default), `false` for none, or per-preset options. */
  presets?: boolean | PresetOptions
  /** Extra plugins to install. */
  plugins?: Plugin[]
}

export type GestureOptions = Omit<GestureDefinition, 'name' | 'classify'>

interface PluginEntry {
  plugin: Plugin
  uninstall: (() => void) | undefined
}

/** Entry point: wires an input source through smoothing into gestures and interactions. */
export class Holokit {
  readonly engine: GestureEngine
  private bus = new Emitter<unknown>()
  private frames = new Emitter<Frame>()
  private smoother: HandSmoother | null
  private unsubscribe: (() => void) | null = null
  private latest: Frame = { timestamp: 0, hands: [] }
  private plugins = new Map<string, PluginEntry>()
  private disabledPlugins = new Map<string, Plugin>()

  private constructor(
    private source: InputSource,
    options: HolokitOptions,
  ) {
    this.engine = new GestureEngine({ builtins: options.builtins, lostGraceMs: options.lostGraceMs })
    this.smoother = options.smoothing === false ? null : new HandSmoother(options.smoothing)
    this.engine.on('*', (e) => this.bus.emit(`${e.gesture}:${e.phase}`, e))
  }

  static async start(options: HolokitOptions = {}): Promise<Holokit> {
    const source = options.source ?? new CameraSource({ ...options.camera, video: options.video ?? options.camera?.video })
    const kit = new Holokit(source, options)

    const presets = options.presets ?? true
    if (presets !== false) {
      const p: PresetOptions = presets === true ? {} : presets
      if (p.grab !== false) kit.use(grabPlugin())
      if (p.rotate !== false) kit.use(rotatePlugin(p.rotate))
      if (p.scale !== false) kit.use(scalePlugin(p.scale))
    }
    for (const plugin of options.plugins ?? []) kit.use(plugin)

    kit.unsubscribe = source.onFrame((f) => kit.handleFrame(f))
    await source.start()
    return kit
  }

  /**
   * Listen to events. Interactions: `'grab:start|update|end'`, `'rotate:...'`, `'scale:...'`.
   * Gestures: `'pinch:start'`, `'fist:end'`, ... Everything: `'*'`.
   */
  on(event: `grab:${GesturePhase}`, cb: (e: GrabEvent) => void): () => void
  on(event: `rotate:${GesturePhase}`, cb: (e: RotateEvent) => void): () => void
  on(event: `scale:${GesturePhase}`, cb: (e: ScaleEvent) => void): () => void
  on(event: '*', cb: (e: HolokitEvent) => void): () => void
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

  /** Subscribe to every smoothed frame (for overlays and interactions). */
  onFrame(cb: (frame: Frame) => void): () => void {
    return this.frames.on('frame', cb)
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

  /** Latest smoothed frame. */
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
  }

  private handleFrame(raw: Frame): void {
    const frame = this.smoother ? this.smoother.smooth(raw) : raw
    this.latest = frame
    this.engine.process(frame)
    this.frames.emit('frame', frame)
  }
}
