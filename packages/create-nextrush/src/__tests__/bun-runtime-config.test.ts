import { describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

seedAllPackageVersions('^0.0.0');

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'bun-app',
    directory: './bun-app',
    style: 'class-based',
    runtime: 'bun',
    middleware: 'minimal',
    packageManager: 'bun',
    git: false,
    install: false,
    ...overrides,
  };
}

describe('Bun class-based project carries decorator flags and routes through the toolchain (task 4.3)', () => {
  it('tsconfig carries experimentalDecorators without emitDecoratorMetadata', () => {
    const files = generateProject(createOptions({}));
    const tsconfig = JSON.parse(files.get('tsconfig.json')!) as {
      compilerOptions: Record<string, unknown>;
    };

    expect(tsconfig.compilerOptions['experimentalDecorators']).toBe(true);
    expect(tsconfig.compilerOptions['emitDecoratorMetadata']).toBeUndefined();
  });

  it('build script routes through `nextrush build` (the dev-tooling toolchain), not a raw Bun.build call', () => {
    const files = generateProject(createOptions({}));
    const pkg = JSON.parse(files.get('package.json')!) as { scripts: Record<string, string> };

    expect(pkg.scripts.build).toContain('nextrush build');
  });
});
