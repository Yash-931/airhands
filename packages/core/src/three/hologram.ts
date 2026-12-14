import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  ShaderMaterial,
  type Object3D,
} from 'three'

export interface HologramOptions {
  /** Base color. Default cyan. */
  color?: number | string
  /** Opacity of the wireframe edges. Default 0.6. */
  edgeOpacity?: number
  /** Edge detection angle in degrees; lower shows more edges. Default 20. */
  edgeAngle?: number
  /** Scanline density. Default 40. */
  scanlines?: number
}

const vertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vY;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vY = position.y;
    gl_Position = projectionMatrix * mv;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uScan;
  uniform float uGlow;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vY;
  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
    float scan = 0.5 + 0.5 * sin(vY * uScan - uTime * 2.5);
    float alpha = 0.06 + fresnel * 0.85 + scan * 0.1 + uGlow * 0.18;
    gl_FragColor = vec4(uColor * (0.6 + fresnel + uGlow * 0.5), alpha);
  }
`

/** A translucent fresnel + scanline material. Animates itself; no per-frame upkeep needed. */
export function hologramMaterial({ color = 0x22d3ee, scanlines = 40 }: Pick<HologramOptions, 'color' | 'scanlines'> = {}): ShaderMaterial {
  const material = new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uTime: { value: 0 }, uScan: { value: scanlines }, uGlow: { value: 0 } },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
  material.onBeforeRender = () => {
    material.uniforms.uTime!.value = performance.now() / 1000
  }
  return material
}

/** Turn any geometry into a glowing hologram: fresnel body plus a wireframe of its edges. */
export function createHologram(geometry: BufferGeometry, options: HologramOptions = {}): Group {
  const { color = 0x22d3ee, edgeOpacity = 0.6, edgeAngle = 20 } = options
  const group = new Group()
  group.add(new Mesh(geometry, hologramMaterial(options)))
  const edges = new LineSegments(
    new EdgesGeometry(geometry, edgeAngle),
    new LineBasicMaterial({ color, transparent: true, opacity: edgeOpacity, blending: AdditiveBlending, depthWrite: false }),
  )
  edges.userData.baseOpacity = edgeOpacity
  group.add(edges)
  return group
}

/** Brighten a hologram: 0 = normal, 1 = fully highlighted. Use for hover/selection feedback. */
export function glow(hologram: Object3D, amount: number): void {
  hologram.traverse((o) => {
    const m = (o as Mesh).material as ShaderMaterial | LineBasicMaterial | undefined
    if (!m) return
    if ('uniforms' in m && m.uniforms.uGlow) m.uniforms.uGlow.value = amount
    else if ('opacity' in m && o.userData.baseOpacity !== undefined) m.opacity = Math.min(1, o.userData.baseOpacity + amount * 0.4)
  })
}
