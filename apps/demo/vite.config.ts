import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const core = (p: string) => fileURLToPath(new URL(`../../packages/core/src/${p}`, import.meta.url))

// Alias to source so edits to core show up instantly without rebuilding dist.
export default defineConfig({
  build: {
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), diagnostics: fileURLToPath(new URL('./diagnostics.html', import.meta.url)), r3f: fileURLToPath(new URL('./r3f.html', import.meta.url)), gallery: fileURLToPath(new URL('./gallery.html', import.meta.url)), solar: fileURLToPath(new URL('./solar-system.html', import.meta.url)), viewer: fileURLToPath(new URL('./model-viewer.html', import.meta.url)), lab: fileURLToPath(new URL('./gesture-lab.html', import.meta.url)), hardening: fileURLToPath(new URL('./hardening.html', import.meta.url)) } },
  },
  resolve: {
    dedupe: ['three', 'react', 'react-dom', '@react-three/fiber'],
    alias: [
      { find: /^holokit\/r3f$/, replacement: core('r3f/index.ts') },
      { find: /^holokit\/three$/, replacement: core('three/index.ts') },
      { find: /^holokit\/testing$/, replacement: core('testing/index.ts') },
      { find: /^holokit$/, replacement: core('index.ts') },
    ],
  },
})
