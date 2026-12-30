import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: {
    decorator: {
      legacy: true,
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: process.env.COVERAGE_HTML ? ['text', 'json', 'html'] : ['json-summary'],
      exclude: ['**/*.test.ts', '**/index.ts'],
    },
  },
});
