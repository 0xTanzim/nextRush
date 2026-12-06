import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { MiddlewarePreset, ProjectOptions, Runtime, Style } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';
import { setPackageVersion } from '../version-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../../../');

function readWorkspaceVersion(...pkgDirSegments: string[]): string {
  const pkgJsonPath = join(WORKSPACE_ROOT, 'packages', ...pkgDirSegments, 'package.json');
  const raw = JSON.parse(readFileSync(pkgJsonPath, 'utf-8')) as { version: string };
  return raw.version;
}

const PACKAGE_DIRS: Record<string, string[]> = {
  nextrush: ['nextrush'],
  '@nextrush/types': ['types'],
  '@nextrush/class': ['class'],
  '@nextrush/dev': ['dev'],
  '@nextrush/cors': ['middleware', 'cors'],
  '@nextrush/body-parser': ['middleware', 'body-parser'],
  '@nextrush/helmet': ['middleware', 'helmet'],
  '@nextrush/rate-limit': ['middleware', 'rate-limit'],
  '@nextrush/compression': ['middleware', 'compression'],
  '@nextrush/request-id': ['middleware', 'request-id'],
  '@nextrush/adapter-bun': ['adapters', 'bun'],
  '@nextrush/adapter-deno': ['adapters', 'deno'],
};

function realMajorFor(pkgName: string): number {
  const dirs = PACKAGE_DIRS[pkgName];
  if (!dirs) {
    throw new Error(`No workspace directory mapping for package "${pkgName}" — update PACKAGE_DIRS`);
  }
  const version = readWorkspaceVersion(...dirs);
  const major = version.split('.')[0];
  if (major === undefined) {
    throw new Error(`Could not parse major version from "${version}" for ${pkgName}`);
  }
  return Number(major);
}

function majorFromRange(range: string): number {
  const match = /(\d+)\.\d+\.\d+/.exec(range);
  if (!match || match[1] === undefined) {
    throw new Error(`Could not parse a major version out of range "${range}"`);
  }
  return Number(match[1]);
}

function createOptions(overrides: Partial<ProjectOptions>): ProjectOptions {
  return {
    name: 'matrix-app',
    directory: './matrix-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'api',
    packageManager: 'pnpm',
    git: false,
    install: false,
    ...overrides,
  };
}

const STYLES: readonly Style[] = ['functional', 'class-based', 'full'];
const RUNTIMES: readonly Runtime[] = ['node', 'bun', 'deno'];
const MIDDLEWARE_PRESETS: readonly MiddlewarePreset[] = ['minimal', 'api', 'full'];

describe('generate-then-install matrix (task 2.1 — system-of-record verifier)', () => {
  seedAllPackageVersions('^0.0.0');
  for (const [pkgName, dirs] of Object.entries(PACKAGE_DIRS)) {
    setPackageVersion(pkgName, `^${readWorkspaceVersion(...dirs)}`);
  }

  for (const style of STYLES) {
    for (const runtime of RUNTIMES) {
      for (const middleware of MIDDLEWARE_PRESETS) {
        const cellName = `${style} x ${runtime} x ${middleware}`;

        it(`${cellName}: every emitted dependency range matches its OWN package's real major version`, () => {
          const options = createOptions({ style, runtime, middleware });
          const files = generateProject(options);
          const pkg = JSON.parse(files.get('package.json')!) as {
            dependencies: Record<string, string>;
            devDependencies: Record<string, string>;
          };

          const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
          const failures: string[] = [];

          for (const [pkgName, range] of Object.entries(allDeps)) {
            if (!(pkgName in PACKAGE_DIRS)) continue;
            const emittedMajor = majorFromRange(range);
            const realMajor = realMajorFor(pkgName);
            if (emittedMajor !== realMajor) {
              failures.push(
                `${pkgName}: emitted range "${range}" (major ${emittedMajor}) does not match its own published major ${realMajor} [cell: ${cellName}]`
              );
            }
          }

          expect(failures, failures.join('\n')).toHaveLength(0);
        });
      }
    }
  }
});
