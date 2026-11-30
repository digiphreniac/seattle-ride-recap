/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig, type Plugin } from 'vite'

/**
 * MapLibre v6 ships a self-contained worker module. Vite's dev server would inject its client
 * into it (which breaks in a worker), so serve it untouched in dev and emit it as-is in builds.
 */
function maplibreWorker(): Plugin {
  const require = createRequire(import.meta.url)
  const { version } = require('maplibre-gl/package.json') as { version: string }
  // Versioned so it can be cached forever, like the hashed assets.
  const fileName = `maplibre-gl-worker-${version}.mjs`
  const source = () => readFileSync(require.resolve('maplibre-gl/dist/maplibre-gl-worker.mjs'))
  return {
    name: 'maplibre-worker',
    configureServer(server) {
      server.middlewares.use(`/${fileName}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.end(source())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: source() })
    },
  }
}

export default defineConfig({
  plugins: [vue(), tailwindcss(), maplibreWorker()],
  define: {
    __MAPLIBRE_WORKER__: JSON.stringify(`maplibre-gl-worker-${createRequire(import.meta.url)('maplibre-gl/package.json').version}.mjs`),
  },
  // MapLibre alone is ~1 MB minified; it loads only after a file is added, so the default warning is noise.
  build: { chunkSizeWarningLimit: 1200 },
  test: {
    include: ['src/**/*.test.ts'],
  },
})
