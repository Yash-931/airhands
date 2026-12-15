/** A single hand landmark. x/y are normalized to [0,1] image space, z is relative depth. */
export interface Landmark {
  x: number
  y: number
  z: number
}

/** The user's physical hand. */
export type Handedness = 'Left' | 'Right'

export interface Hand {
  handedness: Handedness
  /** 21 landmarks in MediaPipe order. See `LM`. */
  landmarks: Landmark[]
  /** Detection confidence in [0,1]. */
  score: number
}

export interface Frame {
  /** Milliseconds, monotonic. */
  timestamp: number
  hands: Hand[]
  /** Pixel size of the image the landmarks are normalized to. Sources should set it so view mapping knows the aspect ratio. */
  size?: { width: number; height: number }
}

/** Anything that produces frames of hand landmarks: a camera, a recording, a test mock. */
export interface InputSource {
  start(): Promise<void>
  stop(): void
  /** Subscribe to frames. Returns an unsubscribe function. */
  onFrame(cb: (frame: Frame) => void): () => void
}

/** MediaPipe hand landmark indices. */
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const

/** Pairs of landmark indices that form the hand skeleton, for drawing. */
export const HAND_BONES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]
