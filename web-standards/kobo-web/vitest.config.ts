import { defineConfig } from 'vitest/config'

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    pool: 'threads',
    // Few workers, so many agents can run tests on one machine.
    maxWorkers: Number(process.env.TEST_WORKERS ?? 4),
  },
})
