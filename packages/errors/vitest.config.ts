import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@nextrush/core': path.resolve(root, '../core/src/index.ts'),
      '@nextrush/router': path.resolve(root, '../router/src/index.ts'),
      '@nextrush/telemetry': path.resolve(root, '../telemetry/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    pool: 'threads',
    minWorkers: 1,
    maxWorkers: process.env.CI ? undefined : 2,
    include: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
