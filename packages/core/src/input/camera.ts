import { Emitter } from '../emitter'
import type { Frame, Hand, Handedness, InputSource } from '../types'

export interface CameraSourceOptions {
  /** Video element to use/attach the stream to. One is created (detached) if omitted. */
  video?: HTMLVideoElement
  /** Flip x so coordinates match a mirrored (selfie) display. Default true, except for `facingMode: 'environment'`. */
  mirror?: boolean
  /** Use a specific camera (see `listCameras()`). Takes precedence over `facingMode`. */
  deviceId?: string
  /** Front (`'user'`, default) or back (`'environment'`) camera. */
  facingMode?: 'user' | 'environment'
  /** Preferred capture size in pixels. Default 640x480; use 1280x720 for a video background. */
  width?: number
  height?: number
  /** Preferred frame rate. */
  frameRate?: number
  /** Max hands to track. Default 2. */
  numHands?: number
  /** URL of the MediaPipe WASM directory. Defaults to the jsDelivr CDN. */
  wasmPath?: string
  /** URL of the hand_landmarker.task model. Defaults to Google's hosted model. */
  modelPath?: string
  /** Minimum detection/tracking confidence. Default 0.5. */
  minConfidence?: number
  /** Where MediaPipe runs. Default `'GPU'`, falling back to `'CPU'` if the GPU is unavailable. */
  delegate?: 'GPU' | 'CPU'
}

/** Camera constraints for getUserMedia. A given `deviceId` wins over `facingMode` and is required (fails if unplugged). */
export function buildConstraints(options: CameraSourceOptions = {}): MediaStreamConstraints {
  const video: MediaTrackConstraints = { width: options.width ?? 640, height: options.height ?? 480 }
  if (options.deviceId) video.deviceId = { exact: options.deviceId }
  else video.facingMode = options.facingMode ?? 'user'
  if (options.frameRate) video.frameRate = options.frameRate
  return { video, audio: false }
}

export interface CameraInfo {
  deviceId: string
  /** Empty until the user has granted camera permission once. */
  label: string
}

/** The video input devices. Labels are blank until camera permission has been granted. */
export async function listCameras(): Promise<CameraInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'videoinput').map((d) => ({ deviceId: d.deviceId, label: d.label }))
}

/**
 * The WASM runtime must be the same version as the `@mediapipe/tasks-vision` JavaScript package, so that
 * dependency is pinned exactly in package.json (a test keeps the two in step).
 */
export const DEFAULT_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const DEFAULT_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

/**
 * Webcam hand tracking via MediaPipe HandLandmarker. The WASM runtime loads lazily
 * on start(), so importing airhands stays cheap and SSR-safe.
 */
export class CameraSource implements InputSource {
  private emitter = new Emitter<Frame>()
  private video: HTMLVideoElement
  private stream: MediaStream | null = null
  private landmarker: { detectForVideo(v: HTMLVideoElement, t: number): unknown; close(): void } | null = null
  private raf = 0
  private vfc = 0
  private running = false
  private lastVideoTime = -1

  constructor(private options: CameraSourceOptions = {}) {
    this.video = options.video ?? document.createElement('video')
  }

  async start(): Promise<void> {
    if (this.running) return
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
    const fileset = await FilesetResolver.forVisionTasks(this.options.wasmPath ?? DEFAULT_WASM)
    const conf = this.options.minConfidence ?? 0.5
    const create = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: this.options.modelPath ?? DEFAULT_MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: this.options.numHands ?? 2,
        minHandDetectionConfidence: conf,
        minHandPresenceConfidence: conf,
        minTrackingConfidence: conf,
      })
    // GPU is much faster; where the browser cannot provide it (older Safari, blocked WebGL), fall back to the CPU.
    this.landmarker = await create(this.options.delegate ?? 'GPU').catch((err: unknown) => {
      if (this.options.delegate === 'CPU') throw err
      console.warn('airhands: GPU hand tracking is unavailable, falling back to the CPU.', err)
      return create('CPU')
    })

    if (!this.video.srcObject) {
      this.stream = await navigator.mediaDevices.getUserMedia(buildConstraints(this.options))
      this.video.srcObject = this.stream
    }
    this.video.muted = true
    this.video.playsInline = true
    await this.video.play()

    this.running = true
    this.loop()
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.raf)
    if (this.vfc) (this.video as VideoWithFrameCallback).cancelVideoFrameCallback?.(this.vfc)
    this.vfc = 0
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.landmarker?.close()
    this.landmarker = null
  }

  onFrame(cb: (frame: Frame) => void): () => void {
    return this.emitter.on('frame', cb)
  }

  /**
   * Run detection once per *new camera frame*. `requestVideoFrameCallback` fires exactly once per
   * delivered frame; where it is missing, fall back to every animation frame, skipping repeats of
   * the same frame. (Some browsers advance `currentTime` smoothly for a live stream, so a repeat is
   * not always detectable: that fallback can see the same frame twice, and runs at display rate.)
   */
  private loop = () => {
    if (!this.running) return
    const v = this.video as VideoWithFrameCallback
    if (v.requestVideoFrameCallback) {
      const onFrame = () => {
        if (!this.running) return
        this.vfc = v.requestVideoFrameCallback!(onFrame)
        this.detect()
      }
      this.vfc = v.requestVideoFrameCallback(onFrame)
      return
    }
    const tick = () => {
      if (!this.running) return
      this.raf = requestAnimationFrame(tick)
      if (this.video.readyState < 2 || this.video.currentTime === this.lastVideoTime) return
      this.lastVideoTime = this.video.currentTime
      this.detect()
    }
    tick()
  }

  private detect(): void {
    const v = this.video
    if (!this.landmarker || v.readyState < 2) return
    const now = performance.now()
    const result = this.landmarker.detectForVideo(v, now) as {
      landmarks: { x: number; y: number; z: number }[][]
      handedness: { categoryName: string; score: number }[][]
    }
    const mirror = this.options.mirror ?? this.options.facingMode !== 'environment'

    const hands: Hand[] = result.landmarks.map((lms, i) => {
      const cat = result.handedness[i]?.[0]
      // Verified on a real MacBook webcam (raw, un-flipped feed): MediaPipe's label already
      // matches the user's physical hand, so it is used as-is. Do not swap it.
      const handedness: Handedness = cat?.categoryName === 'Left' ? 'Left' : 'Right'
      return {
        handedness,
        score: cat?.score ?? 0,
        landmarks: lms.map((p) => ({ x: mirror ? 1 - p.x : p.x, y: p.y, z: p.z })),
      }
    })
    this.emitter.emit('frame', { timestamp: now, hands, size: { width: v.videoWidth, height: v.videoHeight } })
  }
}
