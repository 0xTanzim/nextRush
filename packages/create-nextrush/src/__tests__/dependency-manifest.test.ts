import { beforeEach, describe, expect, it } from 'vitest';

import { runtimePolicy } from '../constants.js';
import { getManifestPackageNames } from '../dependency-manifest.js';
import { generateProject } from '../generator.js';
import { getAllPossiblePackageNames, getDependencies } from '../templates/package-json.js';
import type { ProjectOptions } from '../types.js';
import { seedAllPackageVersions } from './test-helpers.js';

beforeEach(() => {
  seedAllPackageVersions('^3.0.0');
});

const STYLES: ProjectOptions['style'][] = ['functional', 'class-based', 'full'];
const RUNTIMES: ProjectOptions['runtime'][] = ['node', 'bun', 'deno'];
const MIDDLEWARE: ProjectOptions['middleware'][] = ['minimal', 'api', 'full'];

function createOptions(overrides: Partial<ProjectOptions> = {}): ProjectOptions {
  return {
    name: 'manifest-app',
    directory: './manifest-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
    ...overrides,
  };
}

describe('dependency manifest system', () => {
  describe('package-name set derives from the manifest', () => {
    it('getAllPossiblePackageNames contains every manifest key that resolves via the registry', () => {
      const names = getAllPossiblePackageNames();
      for (const key of getManifestPackageNames()) {
        if (['typescript', 'vitest', '@types/node', 'dotenv', 'oxlint', 'reflect-metadata'].includes(key)) continue;
        expect(names).toContain(key);
      }
    });

    it('adding a manifest key automatically adds it to the probed set (no separate list)', () => {
      const names = getAllPossiblePackageNames();
      const manifestKeys = getManifestPackageNames();
      const known = new Set([
        ...manifestKeys,
        ...['@nextrush/cors', '@nextrush/body-parser', '@nextrush/helmet', '@nextrush/rate-limit', '@nextrush/compression', '@nextrush/request-id'],
        ...['@nextrush/adapter-bun', '@nextrush/adapter-deno'],
      ]);
      for (const name of names) {
        expect(known.has(name), `unexpected probed package ${name}`).toBe(true);
      }
    });
  });

  describe('getDependencies derives from the manifest', () => {
    it('produces the same dependency sets as the previous if-branch model for every combination', () => {
      for (const style of STYLES) {
        for (const runtime of RUNTIMES) {
          for (const middleware of MIDDLEWARE) {
            const deps = getDependencies(createOptions({ style, runtime, middleware }));

            expect(deps.dependencies['nextrush']).toBe('^3.0.0');

            if (runtime === 'deno') {
              expect(deps.dependencies['dotenv']).toBeUndefined();
            } else {
              expect(deps.dependencies['dotenv']).toBe('^17.4.2');
            }

            const isClass = style === 'class-based' || style === 'full';
            if (isClass) {
              expect(deps.dependencies['reflect-metadata']).toBeUndefined();
              expect(deps.dependencies['@nextrush/class']).toBe('^3.0.0');
            } else {
              expect(deps.dependencies['reflect-metadata']).toBeUndefined();
              expect(deps.dependencies['@nextrush/class']).toBeUndefined();
            }

            expect(deps.devDependencies['@nextrush/dev']).toBe('^3.0.0');
            expect(deps.devDependencies['@nextrush/types']).toBe('^3.0.0');
            expect(deps.devDependencies['typescript']).toBeDefined();
            expect(deps.devDependencies['vitest']).toBeDefined();
            if (runtime === 'deno') {
              expect(deps.devDependencies['@types/node']).toBeUndefined();
            } else {
              expect(deps.devDependencies['@types/node']).toBeDefined();
            }
          }
        }
      }
    });

    it('middleware and adapter presets still compose with the manifest', () => {
      const api = getDependencies(createOptions({ middleware: 'api' }));
      expect(api.dependencies['@nextrush/cors']).toBe('^3.0.0');
      expect(api.dependencies['@nextrush/body-parser']).toBe('^3.0.0');
      expect(api.dependencies['@nextrush/helmet']).toBe('^3.0.0');

      const bun = getDependencies(createOptions({ runtime: 'bun' }));
      expect(bun.dependencies['@nextrush/adapter-bun']).toBe('^3.0.0');
    });
  });

  describe('third-party and workspace packages resolve identically', () => {
    it('dotenv is toolchain-sourced (not probed), and workspace packages fall back per-package', async () => {
      const names = getAllPossiblePackageNames();
      expect(names).not.toContain('dotenv');

      const originalFetch = globalThis.fetch;
      globalThis.fetch = (() => Promise.reject(new Error('network unreachable'))) as unknown as typeof fetch;
      try {
        const { resolveVersions } = await import('../npm-version.js');
        const { versions } = await resolveVersions(['nextrush', '@nextrush/dev']);
        expect(versions.get('nextrush')).toBeDefined();
        expect(versions.get('@nextrush/dev')).toBeDefined();
        expect(versions.get('@nextrush/dev')).not.toBe(versions.get('nextrush'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('runtime policy drives engines and @types/node cap', () => {
    it('generated engines.node derives from the runtime policy value', () => {
      const files = generateProject(createOptions({}));
      const pkg = JSON.parse(files.get('package.json')!) as { engines?: { node?: string } };
      expect(pkg.engines?.node).toBe(`>=${runtimePolicy.node.minMajor}.0.0`);
    });

    it('the @types/node cap aligns with the same runtime policy value', () => {
      const files = generateProject(createOptions({}));
      const pkg = JSON.parse(files.get('package.json')!) as {
        devDependencies: Record<string, string>;
      };
      const typesNode = pkg.devDependencies['@types/node'];
      const major = Number(/(\d+)/.exec(typesNode)?.[1]);
      expect(major).toBeLessThanOrEqual(runtimePolicy.node.minMajor);
    });
  });
});
