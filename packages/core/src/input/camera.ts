import { Emitter } from '../emitter'
import type { Frame, Hand, Handedness, InputSource } from '../types'

export interface CameraSourceOptions {
  /** Video element to use/attach the stream to. One is created (detached) if omitted. */
  video?: HTMLVideoElement
  /** Flip x so coordinates match a mirrored (selfie) display. Default true. */
  mirror?: boolean
  /** Max hands to track. Default 2. */
  numHands?: number
  /** URL of the MediaPipe WASM directory. Defaults to the jsDelivr CDN. */
  wasmPath?: string
  /** URL of the hand_landmarker.task model. Defaults to Google's hosted model. */
  modelPath?: string
  /** Minimum detection/tracking confidence. Default 0.5. */
  minConfidence?: number
}

const DEFAULT_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const DEFAULT_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

/**
 * Webcam hand tracking via MediaPipe HandLandmarker. The WASM runtime loads lazily
 * on start(), so importing holokit stays cheap and SSR-safe.
 */
export class CameraSource implements InputSource {
  private emitter = new Emitter<Frame>()
  private video: HTMLVideoElement
  private stream: MediaStream | null = null
  private landmarker: { detectForVideo(v: HTMLVideoElement, t: number): unknown; close(): void } | null = null
  private raf = 0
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
    this.landmarker = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: this.options.modelPath ?? DEFAULT_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: this.options.numHands ?? 2,
      minHandDetectionConfidence: conf,
      minHandPresenceConfidence: conf,
      minTrackingConfidence: conf,
    })

    if (!this.video.srcObject) {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' },
        audio: false,
      })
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
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.landmarker?.close()
    this.landmarker = null
  }

  onFrame(cb: (frame: Frame) => void): () => void {
    return this.emitter.on('frame', cb)
  }

  private loop = () => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.loop)
    const v = this.video
    if (!this.landmarker || v.readyState < 2 || v.currentTime === this.lastVideoTime) return
    this.lastVideoTime = v.currentTime

    const now = performance.now()
    const result = this.landmarker.detectForVideo(v, now) as {
      landmarks: { x: number; y: number; z: number }[][]
      handedness: { categoryName: string; score: number }[][]
    }
    const mirror = this.options.mirror ?? true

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
    this.emitter.emit('frame', { timestamp: now, hands })
  }
}
