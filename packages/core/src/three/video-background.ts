import { SRGBColorSpace, Vector2, VideoTexture, type Camera, type Scene, type WebGLRenderer } from 'three'

export interface VideoBackgroundOptions {
  /**
   * `'cover'` (default) fills the viewport and crops the overflow, like CSS `object-fit: cover`.
   * `'stretch'` squashes the whole image to the viewport. Pair `'cover'` with `view: { fit: 'cover' }`
   * on AirHands so hands line up with the video. (`'contain'` isn't offered for a texture background:
   * use a CSS-positioned `<video>` behind a transparent canvas for letterboxing.)
   */
  fit?: 'cover' | 'stretch'
  /** Flip horizontally so the video reads like a mirror. Default true (matches the mirrored hand coordinates). */
  mirror?: boolean
}

const canvasSize = new Vector2()

export interface VideoBackground {
  readonly texture: VideoTexture
  /** Restore the previous background and free the texture. */
  dispose(): void
}

/**
 * Show a webcam `<video>` as the scene background so 3D objects float in front of the user.
 * It follows window resizes and video size changes on its own (it hooks `scene.onBeforeRender`).
 *
 *     const kit = await AirHands.start({ video, view: { fit: 'cover' } })
 *     videoBackground(scene, video)
 */
export function videoBackground(scene: Scene, video: HTMLVideoElement, { fit = 'cover', mirror = true }: VideoBackgroundOptions = {}): VideoBackground {
  const texture = new VideoTexture(video)
  texture.colorSpace = SRGBColorSpace
  const previousBackground = scene.background
  const previousHook = scene.onBeforeRender
  scene.background = texture

  const update = (viewAspect: number) => {
    const ia = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : viewAspect
    let rx = 1
    let ry = 1
    if (fit === 'cover') {
      if (ia > viewAspect) rx = viewAspect / ia // wider than the viewport: show the middle band
      else ry = ia / viewAspect
    }
    const ox = (1 - rx) / 2
    const oy = (1 - ry) / 2
    // Mirroring: u' = ox + rx - rx*u, i.e. negative repeat with the offset moved to the far edge.
    texture.repeat.set(mirror ? -rx : rx, ry)
    texture.offset.set(mirror ? ox + rx : ox, oy)
  }

  scene.onBeforeRender = function (renderer: WebGLRenderer, s: Scene, camera: Camera, ...rest: unknown[]) {
    const aspect = (camera as { aspect?: number }).aspect
    if (aspect && aspect > 0) update(aspect)
    else {
      // Orthographic cameras have no aspect: use the canvas size.
      const size = renderer.getSize(canvasSize)
      if (size.y > 0) update(size.x / size.y)
    }
    ;(previousHook as (...a: unknown[]) => void).call(this, renderer, s, camera, ...rest)
  }

  return {
    texture,
    dispose() {
      if (scene.background === texture) scene.background = previousBackground
      scene.onBeforeRender = previousHook
      texture.dispose()
    },
  }
}
