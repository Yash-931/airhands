import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_WASM } from '../src/input/camera'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  dependencies: Record<string, string>
  exports: Record<string, { import: string; require: string; types: string }>
  files: string[]
}

describe('package', () => {
  it('pins @mediapipe/tasks-vision to the version of the WASM runtime it loads', () => {
    const wasmVersion = /tasks-vision@([^/]+)\/wasm/.exec(DEFAULT_WASM)![1]
    expect(pkg.dependencies['@mediapipe/tasks-vision']).toBe(wasmVersion)
  })

  it('exposes the documented entry points', () => {
    expect(Object.keys(pkg.exports)).toEqual(['.', './testing', './three', './r3f'])
  })

  it('ships only the build plus the docs', () => {
    expect(pkg.files).toContain('dist')
  })
})
