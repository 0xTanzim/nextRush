import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@nextrush/core': path.resolve(root, '../core/src/index.ts'),
      '@nextrush/router': path.resolve(root, '../router/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    pool: 'threads',
    minWorkers: 1,
    maxWorkers: process.env.CI ? undefined : 2,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: process.env.COVERAGE_HTML ? ['text', 'json', 'html'] : ['json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts', 'src/index.ts'],
    },
  },
});
