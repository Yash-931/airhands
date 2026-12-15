import type { Frame, Hand, Landmark } from './types'

/** How the camera image is laid out in the viewport. */
export type Fit =
  /** The image is stretched to the whole viewport (default). Simple, no cropping. */
  | 'stretch'
  /** The image fills the viewport, cropping the overflow (like CSS `object-fit: cover`). Use with a video background. */
  | 'cover'
  /** The whole image is visible, letterboxed (like `object-fit: contain`). */
  | 'contain'

/** A sub-rectangle of the camera image, in normalized image coordinates. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface ViewOptions {
  /** How the camera image maps onto the viewport. Default `'stretch'`. */
  fit?: Fit
  /** Viewport width / height. A function is re-read every frame (e.g. `() => camera.aspect`). Default: the window's. */
  aspect?: number | (() => number)
  /** Image aspect to assume when a source does not report `frame.size`. Default 4/3. */
  imageAspect?: number
  /**
   * "Reach": only this part of the camera image is mapped onto the whole viewport, so small
   * hand movements cross the screen. A number is the centered fraction (0.7 = middle 70%);
   * a Rect picks any region. This amplifies motion, so don't combine it with a video shown
   * aligned behind the scene: the hand would no longer sit over its own image.
   */
  zone?: number | Rect
}

export interface ViewMapper {
  /** True when mapping changes nothing (stretch, no zone). */
  readonly identity: boolean
  /** The viewport aspect ratio currently in effect. */
  viewAspect(): number
  mapPoint<T extends { x: number; y: number }>(p: T, size?: Frame['size']): T
  mapHand(hand: Hand, size?: Frame['size']): Hand
  mapFrame(frame: Frame): Frame
}

const windowAspect = () =>
  typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 4 / 3

const zoneRect = (zone: ViewOptions['zone']): Rect | null => {
  if (zone === undefined) return null
  if (typeof zone === 'number') {
    const z = Math.min(1, Math.max(0.05, zone))
    return z === 1 ? null : { x: (1 - z) / 2, y: (1 - z) / 2, width: z, height: z }
  }
  return zone
}

/**
 * Maps landmarks from camera-image space to viewport space, so hands line up with what is
 * drawn on screen. Order: image -> zone (reach) -> fit. z is untouched; no clamping, so a
 * hand outside the zone maps outside [0,1].
 */
export function createViewMapper(options: ViewOptions = {}): ViewMapper {
  const fit = options.fit ?? 'stretch'
  const rect = zoneRect(options.zone)
  const identity = fit === 'stretch' && !rect
  const viewAspect = () => {
    const a = typeof options.aspect === 'function' ? options.aspect() : options.aspect
    return a && a > 0 ? a : windowAspect()
  }

  const mapPoint = <T extends { x: number; y: number }>(p: T, size?: Frame['size']): T => {
    if (identity) return p
    const imageAspect = size && size.height > 0 ? size.width / size.height : (options.imageAspect ?? 4 / 3)
    let x = p.x
    let y = p.y
    let ra = imageAspect // aspect of the region being shown
    if (rect) {
      x = (x - rect.x) / rect.width
      y = (y - rect.y) / rect.height
      ra = (imageAspect * rect.width) / rect.height
    }
    const va = viewAspect()
    if (fit === 'cover') {
      if (ra > va) x = (x - 0.5) * (ra / va) + 0.5 // wider than the viewport: sides are cropped
      else y = (y - 0.5) * (va / ra) + 0.5 // taller: top and bottom are cropped
    } else if (fit === 'contain') {
      if (ra > va) y = (y - 0.5) * (va / ra) + 0.5 // letterbox bars top and bottom
      else x = (x - 0.5) * (ra / va) + 0.5 // pillarbox bars left and right
    }
    return { ...p, x, y }
  }

  const mapHand = (hand: Hand, size?: Frame['size']): Hand =>
    identity ? hand : { ...hand, landmarks: hand.landmarks.map((l): Landmark => mapPoint(l, size)) }

  return {
    identity,
    viewAspect,
    mapPoint,
    mapHand,
    mapFrame: (frame) => (identity ? frame : { ...frame, hands: frame.hands.map((h) => mapHand(h, frame.size)) }),
  }
}
