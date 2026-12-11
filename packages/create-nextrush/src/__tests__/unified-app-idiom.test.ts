import { describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions, Style } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'idiom-app',
    directory: './idiom-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
    ...overrides,
  };
}

const STYLES: readonly Style[] = ['functional', 'class-based', 'full'];

describe('templates share one app-construction idiom and a lean app tsconfig (task 6.3)', () => {
  for (const style of STYLES) {
    it(`${style}: uses createApp({ router, env: config.nodeEnv }), not createApp() + a separate mount`, () => {
      seedAllPackageVersions('^0.0.0');
      const files = generateProject(createOptions({ style }));
      const entry = files.get('src/app.ts')!;

      expect(entry).toContain('createApp({ router, env: config.nodeEnv })');
      expect(entry).not.toContain('createApp()');
    });

    it(`${style}: mounts built-in errorHandler() with production redaction and stack guard as first middleware`, () => {
      seedAllPackageVersions('^0.0.0');
      const files = generateProject(createOptions({ style }));
      const entry = files.get('src/app.ts')!;

      expect(entry).toContain("errorHandler } from 'nextrush'");
      expect(entry).toContain(
        "app.use(errorHandler({ includeStack: config.nodeEnv !== 'production', isProduction: config.nodeEnv === 'production' }));"
      );
      expect(files.has('src/middleware/error-handler.ts')).toBe(false);
    });

    it(`${style}: tsconfig does not emit declaration/declarationMap for a private app`, () => {
      seedAllPackageVersions('^0.0.0');
      const files = generateProject(createOptions({ style }));
      const tsconfig = JSON.parse(files.get('tsconfig.json')!) as {
        compilerOptions: Record<string, unknown>;
      };

      expect(tsconfig.compilerOptions['declaration']).toBe(false);
      expect(tsconfig.compilerOptions['declarationMap']).toBe(false);
    });
  }
});
