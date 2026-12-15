import { BoxGeometry, DirectionalLight, Group, LineSegments, Mesh, MeshBasicMaterial, Object3D, Vector3, EdgesGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { createExplodedView, findParts } from '../src/three'

const box = (size = 0.5) => new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial())

/** root > wrapper > four meshes around the origin (a typical "scene root" wrapper chain). */
function assembly(positions: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) {
  const root = new Group()
  const wrapper = new Group()
  root.add(wrapper)
  const parts = positions.map(([x, y, z]) => {
    const m = box()
    m.position.set(x, y, z)
    wrapper.add(m)
    return m
  })
  root.updateMatrixWorld(true)
  return { root, wrapper, parts }
}

describe('findParts', () => {
  it('descends through single-child wrappers to the first branching node', () => {
    const { root, parts } = assembly()
    expect(findParts(root)).toEqual(parts)
  })

  it('ignores subtrees without meshes (edge lines, lights, empty groups)', () => {
    const { root, wrapper, parts } = assembly()
    wrapper.add(new LineSegments(new EdgesGeometry(new BoxGeometry())))
    wrapper.add(new DirectionalLight())
    wrapper.add(new Group())
    expect(findParts(root)).toEqual(parts)
  })

  it('keeps a part together with its own edge lines', () => {
    const root = new Group()
    for (let i = 0; i < 2; i++) {
      const part = new Group()
      part.add(box(), new LineSegments(new EdgesGeometry(new BoxGeometry())))
      root.add(part)
    }
    expect(findParts(root)).toEqual(root.children)
  })

  it('a single mesh (even wrapped, even with edges) has one part at most', () => {
    const root = new Group()
    const mesh = box()
    mesh.add(new LineSegments(new EdgesGeometry(new BoxGeometry())))
    root.add(new Group().add(mesh))
    expect(findParts(root)).toEqual([mesh])
    expect(findParts(box())).toEqual([])
  })
})

describe('createExplodedView', () => {
  const positionsOf = (parts: Object3D[]) => parts.map((p) => p.position.clone())

  it('amount 0 changes nothing; amount 1 pushes every part away from the center', () => {
    const { root, parts } = assembly()
    const before = positionsOf(parts)
    const view = createExplodedView(root)
    expect(view.parts).toEqual(parts)
    expect(positionsOf(parts)).toEqual(before)

    view.amount = 1
    // size = 2.5 (the whole extent), offset = 1: 1 * spread 1.5 + size * separation 0.15 = 1.875
    expect(parts[0]!.position.x).toBeCloseTo(1 + 1.875, 6)
    expect(parts[1]!.position.x).toBeCloseTo(-1 - 1.875, 6)
    expect(parts[2]!.position.y).toBeCloseTo(1 + 1.875, 6)
    expect(parts[3]!.position.y).toBeCloseTo(-1 - 1.875, 6)
    for (const p of parts) expect(p.position.z).toBeCloseTo(0, 6)
  })

  it('moves proportionally with amount and clamps to 0..1', () => {
    const { root, parts } = assembly()
    const view = createExplodedView(root)
    view.amount = 0.5
    expect(parts[0]!.position.x).toBeCloseTo(1 + 1.875 / 2, 6)
    view.amount = 7
    expect(view.amount).toBe(1)
    expect(parts[0]!.position.x).toBeCloseTo(2.875, 6)
    view.amount = -3
    expect(view.amount).toBe(0)
    expect(parts[0]!.position.x).toBe(1)
  })

  it('reset() and dispose() restore the exact assembled pose', () => {
    const { root, parts } = assembly()
    const before = positionsOf(parts)
    const view = createExplodedView(root)
    view.amount = 0.8
    view.reset()
    expect(positionsOf(parts)).toEqual(before)
    view.amount = 1
    view.dispose()
    expect(positionsOf(parts)).toEqual(before)
  })

  it('a part sitting exactly at the center still separates', () => {
    const { root, parts } = assembly([[1, 0, 0], [-1, 0, 0], [0, 0, 0]])
    createExplodedView(root).amount = 1
    expect(parts[2]!.position.length()).toBeGreaterThan(0.1)
  })

  it("axis 'y' pulls parts apart along y only", () => {
    const { root, parts } = assembly([[1, 0.5, 0.3], [-1, -0.5, -0.3], [0, 1, 0]])
    createExplodedView(root, { axis: 'y' }).amount = 1
    expect(parts[0]!.position.x).toBe(1)
    expect(parts[0]!.position.z).toBe(0.3)
    expect(parts[0]!.position.y).toBeGreaterThan(0.5)
    expect(parts[1]!.position.y).toBeLessThan(-0.5)
  })

  it("explodes in the model's own frame, however the model is rotated or placed", () => {
    const a = assembly()
    createExplodedView(a.root).amount = 1

    const b = assembly()
    b.root.rotation.set(0.7, 1.2, -0.4)
    b.root.position.set(3, -2, 5)
    b.root.scale.setScalar(2.5)
    b.root.updateMatrixWorld(true)
    createExplodedView(b.root).amount = 1

    for (let i = 0; i < 4; i++) expect(b.parts[i]!.position.distanceTo(a.parts[i]!.position)).toBeLessThan(1e-9)
  })

  it('handles parts under a scaled or rotated parent', () => {
    // The same physical layout (0.5-wide parts at x = +-2) built two ways.
    const plain = assembly([[2, 0, 0], [-2, 0, 0]])
    createExplodedView(plain.root).amount = 1

    const wrapped = new Group()
    const wrapper = new Group()
    wrapper.scale.setScalar(2)
    wrapper.rotation.y = Math.PI / 2 // a quarter turn keeps a cube's extent, so the layouts are comparable
    wrapped.add(wrapper)
    wrapped.updateMatrixWorld(true)
    const parts = [2, -2].map((x) => {
      const m = box(0.25) // 0.5 wide once the wrapper's scale is applied
      m.position.copy(wrapper.worldToLocal(new Vector3(x, 0, 0)))
      wrapper.add(m)
      return m
    })
    wrapped.updateMatrixWorld(true)
    createExplodedView(wrapped).amount = 1
    wrapped.updateMatrixWorld(true)

    const world = (m: Object3D) => m.getWorldPosition(new Vector3())
    for (let i = 0; i < 2; i++) {
      expect(world(parts[i]!).x).toBeCloseTo(world(plain.parts[i]!).x, 6)
      expect(world(parts[i]!).y).toBeCloseTo(0, 6)
      expect(world(parts[i]!).z).toBeCloseTo(0, 6)
    }
  })

  it('accepts a custom parts selector, and survives fewer than two parts', () => {
    const { root, parts } = assembly()
    const view = createExplodedView(root, { parts: () => [parts[0]!, parts[2]!] })
    expect(view.parts).toEqual([parts[0], parts[2]])
    view.amount = 1
    expect(parts[1]!.position.toArray()).toEqual([-1, 0, 0]) // untouched

    const lone = assembly([[1, 0, 0]])
    const one = createExplodedView(lone.root)
    expect(one.parts).toHaveLength(1)
    expect(() => (one.amount = 1)).not.toThrow()
  })
})
