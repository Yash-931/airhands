import type { Frame, Hand, Handedness, Landmark } from '../types'

export type Pose = 'open' | 'fist' | 'pinch' | 'point'

type Finger = 'index' | 'middle' | 'ring' | 'pinky'
type FingerShape = 'extended' | 'curled' | 'pinching'

const WRIST: Landmark = { x: 0.5, y: 0.8, z: 0 }
// Knuckle positions: the wrist-to-middle-knuckle distance is 0.2, so hand size is 0.2.
const MCP: Record<Finger, Landmark> = {
  index: { x: 0.46, y: 0.62, z: 0 },
  middle: { x: 0.5, y: 0.6, z: 0 },
  ring: { x: 0.54, y: 0.62, z: 0 },
  pinky: { x: 0.58, y: 0.65, z: 0 },
}

const at = (base: Landmark, dx: number, dy: number): Landmark => ({ x: base.x + dx, y: base.y + dy, z: base.z })

function finger(name: Finger, shape: FingerShape): Landmark[] {
  const m = MCP[name]
  if (shape === 'extended') return [m, at(m, 0, -0.05), at(m, 0, -0.09), at(m, 0, -0.14)]
  if (shape === 'pinching') return [m, at(m, -0.005, -0.03), at(m, -0.02, -0.03), at(m, -0.03, -0.025)]
  return [m, at(m, 0, -0.04), at(m, 0, -0.03), at(m, 0, 0.03)]
}

/** Synthesize a plausible 21-landmark hand in a given pose. For tests and camera-less demos. */
export function makeHand(
  pose: Pose,
  { handedness = 'Right', dx = 0, dy = 0, scale = 1 }: { handedness?: Handedness; dx?: number; dy?: number; scale?: number } = {},
): Hand {
  const poseShapes: Record<Pose, Record<Finger, FingerShape>> = {
    open: { index: 'extended', middle: 'extended', ring: 'extended', pinky: 'extended' },
    fist: { index: 'curled', middle: 'curled', ring: 'curled', pinky: 'curled' },
    pinch: { index: 'pinching', middle: 'extended', ring: 'extended', pinky: 'extended' },
    point: { index: 'extended', middle: 'curled', ring: 'curled', pinky: 'curled' },
  }
  const shapes = poseShapes[pose]

  const index = finger('index', shapes.index)
  const thumb: Landmark[] =
    pose === 'open' || pose === 'point'
      ? [at(WRIST, -0.06, -0.04), { x: 0.41, y: 0.72, z: 0 }, { x: 0.39, y: 0.68, z: 0 }, { x: 0.37, y: 0.64, z: 0 }]
      : pose === 'pinch'
        ? [at(WRIST, -0.06, -0.04), { x: 0.42, y: 0.7, z: 0 }, { x: 0.43, y: 0.63, z: 0 }, at(index[3]!, 0.005, 0)]
        : [at(WRIST, -0.06, -0.04), { x: 0.44, y: 0.72, z: 0 }, { x: 0.46, y: 0.68, z: 0 }, { x: 0.47, y: 0.66, z: 0 }]

  const raw = [
    WRIST,
    ...thumb,
    ...index,
    ...finger('middle', shapes.middle),
    ...finger('ring', shapes.ring),
    ...finger('pinky', shapes.pinky),
  ]

  const landmarks = raw.map((p) => ({
    x: WRIST.x + (p.x - WRIST.x) * scale + dx,
    y: WRIST.y + (p.y - WRIST.y) * scale + dy,
    z: p.z,
  }))
  return { handedness, landmarks, score: 0.99 }
}

export function makeFrame(timestamp: number, ...hands: Hand[]): Frame {
  return { timestamp, hands }
}
