import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Protocol, simulator and data code is plain TypeScript; it is tested in Node
// without booting Nuxt.
export default defineConfig({
  resolve: {
    alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) },
  },
  test: {
    include: ['app/**/*.test.ts'],
    environment: 'node',
  },
})
