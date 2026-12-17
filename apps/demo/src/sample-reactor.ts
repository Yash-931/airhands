import { createHologram } from 'airhands/three'
import { BoxGeometry, CylinderGeometry, Group, SphereGeometry, TorusGeometry } from 'three'

/** A small multi-part assembly (twelve separate parts), so the exploded view has something to take apart. */
export function buildReactor(): Group {
  const reactor = new Group()
  const part = (geometry: Parameters<typeof createHologram>[0], color: number, x: number, y: number, z: number, rotZ = 0) => {
    const wrapper = new Group()
    wrapper.position.set(x, y, z)
    wrapper.rotation.z = rotZ
    wrapper.add(createHologram(geometry, { color }))
    reactor.add(wrapper)
  }
  const disc = (r: number, h: number) => new CylinderGeometry(r, r, h, 40).rotateX(Math.PI / 2)
  part(disc(0.62, 0.06), 0x3b82f6, 0, 0, -0.2) // back plate
  part(new TorusGeometry(0.55, 0.045, 12, 56), 0x22d3ee, 0, 0, -0.1) // housing ring
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2
    part(new BoxGeometry(0.3, 0.1, 0.1), 0xe879f9, Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0, a) // coils
  }
  part(new SphereGeometry(0.14, 24, 16), 0xfbbf24, 0, 0, 0.02) // core
  part(new TorusGeometry(0.24, 0.025, 10, 40), 0xfbbf24, 0, 0, 0.06) // inner ring
  part(new TorusGeometry(0.46, 0.03, 12, 48), 0xe0f2fe, 0, 0, 0.14) // front ring
  part(disc(0.64, 0.03), 0x3b82f6, 0, 0, 0.24) // front plate
  return reactor
}
