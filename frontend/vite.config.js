import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import pkg from './package.json' with { type: 'json' }

export default defineConfig(({ command }) => ({
  plugins: [vue()],
  // Shown on the home page as "Updated: v0.0.1 · <deploy time>". A production
  // build stamps its own time (BUILD_TIME is passed in by the deploy); dev shows "dev".
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_TIME__: JSON.stringify(command === 'build' ? process.env.BUILD_TIME || new Date().toISOString() : ''),
  },
  server: {
    port: 4800,
    strictPort: true,
    host: true, // reachable from the Sunmi Flex on the same network
    proxy: {
      // API_URL lets you point a second dev server at another backend (e.g. for testing).
      '/api': { target: process.env.API_URL || 'http://localhost:4801', ws: true, xfwd: true },
    },
  },
  preview: { port: 4800, strictPort: true },
}))
