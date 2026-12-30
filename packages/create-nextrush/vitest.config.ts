import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    pool: 'threads',
    minWorkers: 1,
    maxWorkers: process.env.CI ? undefined : 2,
    globalSetup: ['./vitest.global-setup.ts'],
    include: ['src/**/__tests__/**/*.test.ts'],
  },
});
