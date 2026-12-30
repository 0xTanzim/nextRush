import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getManifestPackageNames } from '../dependency-manifest.js';
import { ScaffoldError } from '../errors.js';
import { generateProject } from '../generator.js';
import { getAllPossiblePackageNames, getDependencies } from '../templates/package-json.js';
import type { MiddlewarePreset, ProjectOptions, Runtime, Style } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  seedAllPackageVersions('^3.0.0');
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const STYLES: ProjectOptions['style'][] = ['functional', 'class-based', 'full'];
const RUNTIMES: ProjectOptions['runtime'][] = ['node', 'bun', 'deno'];
const MIDDLEWARE: ProjectOptions['middleware'][] = ['minimal', 'api', 'full'];
const MANIFEST_KEYS = ['nextrush', 'oxlint', 'dotenv', '@nextrush/class', '@nextrush/dev', '@nextrush/types', 'typescript', 'vitest', '@types/node'];
const PROBED_SORTED = [
  '@nextrush/adapter-bun', '@nextrush/adapter-deno', '@nextrush/body-parser', '@nextrush/class',
  '@nextrush/compression', '@nextrush/cors', '@nextrush/dev', '@nextrush/helmet',
  '@nextrush/rate-limit', '@nextrush/request-id', '@nextrush/types', 'nextrush',
];
const MIDDLEWARE_DEPS: Record<MiddlewarePreset, readonly string[]> = {
  minimal: [],
  api: ['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet'],
  full: ['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet', '@nextrush/rate-limit', '@nextrush/compression', '@nextrush/request-id'],
};
const FALLBACK_ENTRIES: readonly (readonly [string, string])[] = [
  ['nextrush', '^5.0.0-beta.3'], ['@nextrush/dev', '^2.0.0-beta.3'], ['@nextrush/types', '^5.0.0-beta.3'], ['@nextrush/class', '^2.0.0-beta.5'],
  ['@nextrush/cors', '^4.2.1-beta.3'], ['@nextrush/body-parser', '^4.3.1-beta.3'], ['@nextrush/helmet', '^5.0.0-beta.3'], ['@nextrush/rate-limit', '^2.0.0-beta.3'],
  ['@nextrush/compression', '^3.1.2-beta.3'], ['@nextrush/request-id', '^2.0.0-beta.3'], ['@nextrush/adapter-bun', '^2.0.0-beta.0'], ['@nextrush/adapter-deno', '^2.0.0-beta.0'],
];

function createOptions(overrides: Partial<ProjectOptions> = {}): ProjectOptions {
  return {
    name: 'manifest-app', directory: './manifest-app', style: 'functional', runtime: 'node',
    middleware: 'minimal', packageManager: 'npm', git: false, install: false, ...overrides,
  };
}

function expectedSets(style: Style, runtime: Runtime, middleware: MiddlewarePreset) {
  const dependencies: Record<string, string> = { nextrush: '^3.0.0' };
  if (runtime !== 'deno') dependencies.dotenv = '^18.0.10';
  if (style !== 'functional') dependencies['@nextrush/class'] = '^3.0.0';
  for (const name of MIDDLEWARE_DEPS[middleware]) dependencies[name] = '^3.0.0';
  if (runtime === 'bun') dependencies['@nextrush/adapter-bun'] = '^3.0.0';
  if (runtime === 'deno') dependencies['@nextrush/adapter-deno'] = '^3.0.0';
  const devDependencies: Record<string, string> = {
    oxlint: '1.98.0', '@nextrush/dev': '^3.0.0', '@nextrush/types': '^3.0.0', typescript: '^7.1.2', vitest: '^5.1.2',
  };
  if (runtime !== 'deno') devDependencies['@types/node'] = '^24.0.0';
  return { dependencies, devDependencies };
}

async function captureScaffoldError(run: () => Promise<unknown>): Promise<ScaffoldError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ScaffoldError);
  return caught as ScaffoldError;
}

describe('dependency manifest system', () => {
  it('exposes the exact manifest keys and exact probed package set', () => {
    expect(getManifestPackageNames()).toEqual(MANIFEST_KEYS);
    const names = getAllPossiblePackageNames();
    expect([...names].sort()).toEqual(PROBED_SORTED);
    expect(names).toHaveLength(12);
  });

  it('produces exact dependency sets for every combination, with no reflect-metadata anywhere', () => {
    for (const style of STYLES) {
      for (const runtime of RUNTIMES) {
        for (const middleware of MIDDLEWARE) {
          const deps = getDependencies(createOptions({ style, runtime, middleware }));
          expect(deps, `${style}/${runtime}/${middleware}`).toEqual(expectedSets(style, runtime, middleware));
          expect(Object.hasOwn(deps.dependencies, 'reflect-metadata')).toBe(false);
          expect(Object.hasOwn(deps.devDependencies, 'reflect-metadata')).toBe(false);
        }
      }
    }
  });

  it('matches one fully literal dependency-set anchor', () => {
    expect(getDependencies(createOptions({}))).toEqual({
      dependencies: { nextrush: '^3.0.0', dotenv: '^18.0.10' },
      devDependencies: {
        oxlint: '1.98.0', '@nextrush/dev': '^3.0.0', '@nextrush/types': '^3.0.0',
        typescript: '^7.1.2', vitest: '^5.1.2', '@types/node': '^24.0.0',
      },
    });
  });

  it('falls back to the exact per-package ranges when fetch rejects, and offline returns the same exact map', async () => {
    const { resolveVersions } = await import('../npm-version.js');
    const probed = getAllPossiblePackageNames();
    const offline = await resolveVersions(probed, { offline: true });
    expect(offline.offline).toBe(true);
    expect(offline.versions).toEqual(new Map(FALLBACK_ENTRIES));

    globalThis.fetch = (() => Promise.reject(new Error('network unreachable'))) as unknown as typeof fetch;
    const failed = await resolveVersions(probed);
    expect(failed.offline).toBe(false);
    expect(failed.versions).toEqual(new Map(FALLBACK_ENTRIES));
  });

  it('rejects unknown packages offline and on probe failure with exact ScaffoldError payloads', async () => {
    const { resolveVersions } = await import('../npm-version.js');
    const offlineError = await captureScaffoldError(() => resolveVersions(['dotenv'], { offline: true }));
    expect(offlineError.toJSON()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'SCAFFOLD_VERSION_OFFLINE_MISSING',
      code: 'SCAFFOLD_VERSION_OFFLINE_MISSING',
      message: 'Unable to resolve a version for package "dotenv" in offline mode: no fallback entry exists for it. This usually means a new package was added to the scaffolder without adding it to the fallback map in tsdown.config.ts.',
      status: 500,
    });

    globalThis.fetch = (() => Promise.reject(new Error('network unreachable'))) as unknown as typeof fetch;
    const probeError = await captureScaffoldError(() => resolveVersions(['dotenv']));
    expect(probeError.name).toBe('ScaffoldError');
    expect(probeError.code).toBe('SCAFFOLD_VERSION_UNRESOLVED');
    expect(probeError.status).toBe(500);
    expect(probeError.message).toBe(
      'Unable to resolve a version for package "dotenv": the registry probe failed and no fallback entry exists for it. This usually means a new package was added to the scaffolder without adding it to the fallback map in tsdown.config.ts.'
    );
  });

  it('drives exact engines and @types/node values from runtime, omitting both for deno', () => {
    const nodePkg = JSON.parse(generateProject(createOptions({})).get('package.json')!) as {
      engines?: { node?: string }; devDependencies: Record<string, string>;
    };
    expect(nodePkg.engines).toEqual({ node: '>=24.0.0' });
    expect(nodePkg.devDependencies['@types/node']).toBe('^24.0.0');

    const denoPkg = JSON.parse(generateProject(createOptions({ runtime: 'deno' })).get('package.json')!) as {
      engines?: { node?: string }; devDependencies: Record<string, string>;
    };
    expect(denoPkg.engines).toBeUndefined();
    expect(denoPkg.devDependencies).toEqual({
      oxlint: '1.98.0', '@nextrush/dev': '^3.0.0', '@nextrush/types': '^3.0.0', typescript: '^7.1.2', vitest: '^5.1.2',
    });
  });
});
