import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    // Some open a whole database. On a busy computer that can take more than the usual 5 seconds.
    testTimeout: 20_000,
  },
});
