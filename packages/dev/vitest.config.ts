import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    pool: 'forks',
    minWorkers: 1,
    maxWorkers: process.env.CI ? undefined : 2,
    // Multiple test files mutate the shared examples/dev-cli-fixture (build-e2e runs
    // the real CLI while swc-builder writes nested sources into the same fixture).
    // Running files sequentially removes the cross-worker race (seen on macOS CI).
    fileParallelism: false,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: process.env.COVERAGE_HTML ? ['text', 'json', 'html'] : ['json-summary'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/__tests__/**'],
    },
  },
});
