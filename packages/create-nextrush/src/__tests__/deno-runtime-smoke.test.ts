import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions } from '../types.js';
import { writeFiles } from '../utils.js';
import { seedAllPackageVersions } from './test-helpers.js';

function hasDeno(): boolean {
  try {
    execFileSync('deno', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const DENO_AVAILABLE = hasDeno();

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'deno-smoke-app',
    directory: './deno-smoke-app',
    style: 'class-based',
    runtime: 'deno',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
    ...overrides,
  };
}

describe.skipIf(!DENO_AVAILABLE)('Deno class-based project is configured for working DI (task 4.1)', () => {
  let projectDir: string;

  afterEach(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  it('generates a tsconfig with experimentalDecorators without emitDecoratorMetadata', () => {
    seedAllPackageVersions('^0.0.0');
    projectDir = mkdtempSync(join(tmpdir(), 'nextrush-deno-smoke-'));
    const files = generateProject(createOptions({ style: 'class-based' }));
    writeFiles(projectDir, files);

    const tsconfig = JSON.parse(files.get('tsconfig.json')!) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(tsconfig.compilerOptions['experimentalDecorators']).toBe(true);
    expect(tsconfig.compilerOptions['emitDecoratorMetadata']).toBeUndefined();
  });

  it('generates a full-style project with the same decorator flags', () => {
    seedAllPackageVersions('^0.0.0');
    projectDir = mkdtempSync(join(tmpdir(), 'nextrush-deno-smoke-'));
    const files = generateProject(createOptions({ style: 'full' }));
    writeFiles(projectDir, files);

    const tsconfig = JSON.parse(files.get('tsconfig.json')!) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(tsconfig.compilerOptions['experimentalDecorators']).toBe(true);
    expect(tsconfig.compilerOptions['emitDecoratorMetadata']).toBeUndefined();
  });

  it('routes dev/build scripts through the @nextrush/dev toolchain, not a raw entry-file invocation', () => {
    seedAllPackageVersions('^0.0.0');
    projectDir = mkdtempSync(join(tmpdir(), 'nextrush-deno-smoke-'));
    const files = generateProject(createOptions({ style: 'class-based' }));
    writeFiles(projectDir, files);

    const pkg = JSON.parse(files.get('package.json')!) as { scripts: Record<string, string> };
    expect(pkg.scripts.dev).toContain('npm:nextrush dev');
    expect(pkg.scripts.build).toContain('npm:nextrush build');
  });
});
