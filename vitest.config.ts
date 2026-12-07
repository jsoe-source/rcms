import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
    environment: 'node',
    // Database integration tests each reset the test schema, so files run one at a time.
    fileParallelism: false,
  },
});
