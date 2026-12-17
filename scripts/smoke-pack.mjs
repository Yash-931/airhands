#!/usr/bin/env node
// Packs the package exactly as it would be published, installs it into an empty project, and checks that
// every entry point loads (ESM and CJS) and that a strict TypeScript sample compiles against its types.
// Run from the repo root after `pnpm build`:  pnpm smoke
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const core = resolve(import.meta.dirname, '..', 'packages', 'core')
const work = mkdtempSync(join(tmpdir(), 'airhands-smoke-'))
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })

try {
  mkdirSync(join(work, 'pack'))
  run('npm', ['pack', '--pack-destination', join(work, 'pack')], core)
  const tarball = join(work, 'pack', readdirSync(join(work, 'pack'))[0])

  const app = join(work, 'app')
  mkdirSync(app)
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'smoke', private: true, type: 'module' }))
  run('npm', ['install', '--no-audit', '--no-fund', tarball, 'three@0.187', 'react@19', '@react-three/fiber@9', 'typescript@5', '@types/react@19', '@types/three@0.187'], app)

  writeFileSync(
    join(app, 'esm.mjs'),
    `import { AirHands, fromTemplate, buildTemplate, swipePlugin } from 'airhands'
import { MockSource, makeHand } from 'airhands/testing'
import { createStage, control, createExplodedView, loadModel } from 'airhands/three'
import { AirHandsProvider, useAirHands, Interactive, Stage } from 'airhands/r3f'
const all = { AirHands, fromTemplate, buildTemplate, swipePlugin, MockSource, makeHand, createStage, control, createExplodedView, loadModel, AirHandsProvider, useAirHands, Interactive, Stage }
for (const [name, value] of Object.entries(all)) if (typeof value !== 'function' && (typeof value !== 'object' || value === null)) throw new Error('missing export: ' + name)
console.log('esm ok')`,
  )
  writeFileSync(
    join(app, 'cjs.cjs'),
    `const core = require('airhands'); const three = require('airhands/three'); const r3f = require('airhands/r3f'); const testing = require('airhands/testing')
if (typeof core.AirHands?.start !== 'function' || typeof three.createStage !== 'function' || typeof r3f.Stage !== 'function' || typeof testing.MockSource !== 'function') throw new Error('cjs exports missing')
console.log('cjs ok')`,
  )
  writeFileSync(
    join(app, 'types.ts'),
    `import { AirHands, type SwipeEvent, type PoseTemplate } from 'airhands'
import { createStage } from 'airhands/three'
import { PerspectiveCamera } from 'three'
export async function main(template: PoseTemplate) {
  const kit = await AirHands.start({ video: document.createElement('video'), presets: { swipe: { minSpeed: 2 } } })
  kit.on('swipe:left', (e: SwipeEvent) => e.speed)
  createStage(kit, { camera: new PerspectiveCamera(), depth: true, inertia: { rotate: { friction: 2 } } })
  return template.name
}`,
  )
  console.log(run('node', ['esm.mjs'], app).trim())
  console.log(run('node', ['cjs.cjs'], app).trim())
  run('npx', ['tsc', '--noEmit', '--strict', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--lib', 'es2022,dom', '--skipLibCheck', 'types.ts'], app)
  console.log('types ok')
} finally {
  rmSync(work, { recursive: true, force: true })
}
