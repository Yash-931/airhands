/** Hand-built glTF fixtures: a box with no textures, so parsing needs no DOM or GL. */

export interface BoxSpec {
  /** Box center. */
  at?: [number, number, number]
  /** Box dimensions. */
  dims?: [number, number, number]
}

function boxBuffers({ at = [10, 0, 0], dims = [2, 4, 6] }: BoxSpec = {}) {
  const [cx, cy, cz] = at
  const [w, h, d] = dims
  const positions: number[] = []
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) positions.push(cx + (x * w) / 2, cy + (y * h) / 2, cz + (z * d) / 2)
  // 12 triangles over the 8 corners (ordering is irrelevant to these tests).
  const indices = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3]
  const pos = new Float32Array(positions)
  const idx = new Uint16Array(indices)
  const bin = new Uint8Array(pos.byteLength + idx.byteLength)
  bin.set(new Uint8Array(pos.buffer), 0)
  bin.set(new Uint8Array(idx.buffer), pos.byteLength)
  const min = [cx - w / 2, cy - h / 2, cz - d / 2]
  const max = [cx + w / 2, cy + h / 2, cz + d / 2]
  return { bin, posBytes: pos.byteLength, idxBytes: idx.byteLength, min, max }
}

function gltfJson(spec: BoxSpec, uri?: string) {
  const { bin, posBytes, idxBytes, min, max } = boxBuffers(spec)
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes, byteLength: idxBytes, target: 34963 },
    ],
    buffers: [{ byteLength: bin.byteLength, ...(uri ? { uri } : {}) }],
  }
  return { json, bin }
}

/** A binary .glb of a box (default 2x4x6 centered at x=10). */
export function makeGlb(spec: BoxSpec = {}): ArrayBuffer {
  const { json, bin } = gltfJson(spec)
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonPadded = new Uint8Array(Math.ceil(jsonBytes.length / 4) * 4).fill(0x20)
  jsonPadded.set(jsonBytes)
  const total = 12 + 8 + jsonPadded.length + 8 + bin.length
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true) // 'glTF'
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonPadded.length, true)
  view.setUint32(16, 0x4e4f534a, true) // 'JSON'
  out.set(jsonPadded, 20)
  const binAt = 20 + jsonPadded.length
  view.setUint32(binAt, bin.length, true)
  view.setUint32(binAt + 4, 0x004e4942, true) // 'BIN\0'
  out.set(bin, binAt + 8)
  return out.buffer
}

/** The same box as a text .gltf with the buffer embedded as a data URI. */
export function makeGltfText(spec: BoxSpec = {}): string {
  const { bin } = gltfJson(spec)
  const { json } = gltfJson(spec, `data:application/octet-stream;base64,${btoa(String.fromCharCode(...bin))}`)
  return JSON.stringify(json)
}
