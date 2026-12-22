import { railWidth } from './hud-toggle'

export type BuiltIn = 'knot' | 'icosahedron' | 'torus' | 'reactor'

export interface PlaygroundLayout {
  name: 'row' | 'grid'
  /** Where each built-in object sits (x, y; z is 0). */
  homes: Record<BuiltIn, readonly [number, number]>
  /** Where a dropped model first appears: x is spread at random by up to `spread`. */
  drop: { x: number; y: number; z: number; spread: number }
  /** Half the width and height the built-in objects take up around the origin, for framing. */
  halfWidth: number
  halfHeight: number
}

const ROW: PlaygroundLayout = {
  name: 'row',
  homes: { knot: [-2.4, 0], icosahedron: [0, 0], torus: [2.4, 0], reactor: [0, 1.55] },
  drop: { x: 0, y: -1.5, z: 0, spread: 3.2 },
  halfWidth: 3.7, // the knot reaches 1.28 from its middle, the torus 1.03, the icosahedron 0.95, the reactor 0.64
  halfHeight: 2.2,
}

const GRID: PlaygroundLayout = {
  name: 'grid',
  homes: { knot: [-1.3, 1.35], reactor: [1.3, 1.35], icosahedron: [-1.3, -1.35], torus: [1.3, -1.35] },
  drop: { x: 0, y: 0, z: 1.2, spread: 1.2 }, // in front, between the four
  halfWidth: 2.6,
  halfHeight: 2.65,
}

/**
 * The playground's arrangement (plain three.js and React versions alike): a row with the reactor above
 * where there is room beside the panel, two by two where that room is narrow (phones, portrait tablets,
 * small windows), so the objects stay large. It depends on the window and the rail's width, not on whether
 * the panel is open, so opening the panel does not reshuffle the scene.
 */
export function playgroundLayout(): PlaygroundLayout {
  return (window.innerWidth - railWidth()) / window.innerHeight < 1.25 ? GRID : ROW
}
