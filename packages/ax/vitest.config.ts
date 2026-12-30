import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    passWithNoTests: true,
    pool: 'threads',
    minWorkers: 1,
    maxWorkers: process.env.CI ? undefined : 2,
    include: ['src/**/*.test.ts', 'src/**/__tests__/**/*.test.ts'],
    coverage: {
      exclude: ['**/__tests__/**', '**/*.test.ts'],
    },
  },
});
