import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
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
})
