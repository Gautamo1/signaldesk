import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['server/src/__tests__/**/*.test.ts'],
    // All integration specs share one disposable database; run them one file
    // at a time so TRUNCATE in one file cannot race another file's assertions.
    fileParallelism: false,
  },
})
