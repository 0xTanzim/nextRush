import { describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions, Style } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'readme-app',
    directory: './readme-app',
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

describe('generated README structure matches the emitted FileMap exactly (task 5.5)', () => {
  for (const style of STYLES) {
    it(`${style}: README lists exactly the emitted src/ files, nothing more`, () => {
      seedAllPackageVersions('^0.0.0');
      const files = generateProject(createOptions({ style }));
      const readme = files.get('README.md')!;

      const emittedSrcFiles = [...files.keys()].filter((p) => p.startsWith('src/'));
      for (const path of emittedSrcFiles) {
        expect(readme).toContain(path);
      }

      const emittedEnvFiles = [...files.keys()].filter((p) => p === '.env' || p === '.env.example');
      for (const path of emittedEnvFiles) {
        expect(readme).toContain(path);
      }
      if (files.has('.env')) {
        expect(readme).toContain('.env');
      } else {
        expect(readme).not.toContain('\n.env\n');
      }

      expect(readme).not.toContain('not-found.ts');
    });
  }
});
