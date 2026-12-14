import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { index: 'src/index.ts', testing: 'src/testing/index.ts', three: 'src/three/index.ts', r3f: 'src/r3f/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ['@mediapipe/tasks-vision', 'three', 'react', 'react/jsx-runtime', '@react-three/fiber'],
})
