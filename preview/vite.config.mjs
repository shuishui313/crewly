import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const local = (path) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  root: local('.'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: [{ find: /^\.\/api$/, replacement: local('./mock-api.ts') }],
  },
  build: { assetsInlineLimit: Number.MAX_SAFE_INTEGER, modulePreload: false },
})
