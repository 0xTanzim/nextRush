import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkAppsBoundaries,
  checkDuplicateHelpers,
  checkLayerDirection,
  checkLocBudgets,
  checkTestTypingLedger,
  checkTypesPurity,
  checkUniversalTestTypingAndLint,
  checkUnusedWorkspaceDeps,
  checkWorkspaceCycles,
  collectRealImportSpecifiers,
  validateArchitectureBoundaries,
} from '../validate-architecture-boundaries.ts';

function withTempRepo(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'nr-arch-bounds-'));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root: string, rel: string, body: string): void {
  const abs = join(root, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, body);
}

describe('validate-architecture-boundaries', () => {
  it('keeps import scanning synchronized after division and regex literals', () => {
    expect(
      collectRealImportSpecifiers(`const ratio = ({ value: 1 }) / 2; const re = /import\\('fake'\\)/; import('./real.js');`)
    ).toEqual(new Set(['./real.js']));
  });

  it('does not treat division after a closing parenthesis as a regex literal', () => {
    expect(collectRealImportSpecifiers('const ratio = (6) / 2; import("./real.js");')).toEqual(
      new Set(['./real.js'])
    );
  });

  it('recognizes static template literals in dynamic import calls', () => {
    expect(collectRealImportSpecifiers('void import(`./static-module.js`);')).toEqual(
      new Set(['./static-module.js'])
    );
  });

  it('flags all runtime exports under packages/types/src while allowing type-only exports and declare const unique symbol', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(
        root,
        'packages/types/src/bad.ts',
        [
          'export function escapeHtml(value: string): string { return value; }',
          'export class Helper {}',
          'export const HTTP_METHODS = ["GET"] as const;',
          'export const make = () => 1;',
          'export let counter = 0;',
          'export var legacy = 1;',
          'export enum Status { Ok = 1 }',
          'export { runtimeValue } from "./runtime";',
          'export * from "./all";',
        ].join('\n')
      );
      write(
        root,
        'packages/types/src/good.ts',
        [
          'export type Method = "GET" | "POST";',
          'export interface Context { readonly method: Method; }',
          'export declare const STAGE_KIND: unique symbol;',
          'export declare const BODY_READER: unique symbol;',
          'export type { Other } from "./other";',
          'export { type Alpha, type Beta as Gamma } from "./alpha";',
          'export type * from "./ns";',
        ].join('\n')
      );
      const violations = checkTypesPurity(root);
      const badViolations = violations.filter((v) => v.file === 'packages/types/src/bad.ts');
      const goodViolations = violations.filter((v) => v.file === 'packages/types/src/good.ts');
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('escapeHtml'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('Helper'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('HTTP_METHODS'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('make'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('counter'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('legacy'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('Status'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('runtimeValue'))).toBe(true);
      expect(badViolations.some((v) => v.rule === 'types-purity' && v.detail.includes('./all'))).toBe(true);
      expect(goodViolations).toEqual([]);
    });
  });

  it('flags runtime imports from @nextrush/types in src/*.ts and dist/*.js while allowing type-only imports', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(root, 'packages/demo/package.json', JSON.stringify({ name: '@nextrush/demo' }));
      write(
        root,
        'packages/demo/src/good.ts',
        [
          `import type { Context } from '@nextrush/types';`,
          `import type * as Types from '@nextrush/types';`,
          `import { type Logger, type Next as NextFn } from '@nextrush/types';`,
          `export type { Context, Types, Logger, NextFn };`,
          `export { type RouteMeta } from '@nextrush/types/meta';`,
          `export interface Holder {`,
          `  readonly ctx: import('@nextrush/types').Context;`,
          `  readonly items: readonly import('@nextrush/types').MiddlewareIdentity[];`,
          `}`,
          `export const cast = (v: unknown) => v as import('@nextrush/types').Logger;`,
          `// import { Fake } from '@nextrush/types';`,
          `const note = "import { AlsoFake } from '@nextrush/types'";`,
          `export { note };`,
        ].join('\n')
      );
      write(
        root,
        'packages/demo/src/bad-named.ts',
        `import { type Context, HTTP_METHODS } from '@nextrush/types';\nexport { HTTP_METHODS };\nexport type C = Context;\n`
      );
      write(
        root,
        'packages/demo/src/bad-default.ts',
        `import typesDefault from '@nextrush/types';\nexport { typesDefault };\n`
      );
      write(
        root,
        'packages/demo/src/bad-side-effect.ts',
        `import '@nextrush/types/symbols';\n`
      );
      write(
        root,
        'packages/demo/src/bad-reexport.ts',
        `export { HTTP_METHODS } from '@nextrush/types';\n`
      );
      write(
        root,
        'packages/demo/src/bad-star-reexport.ts',
        `export * from '@nextrush/types';\n`
      );
      write(
        root,
        'packages/demo/src/bad-dynamic.ts',
        `export const load = () => import('@nextrush/types');\n`
      );
      write(
        root,
        'packages/demo/src/bad-dynamic-then.ts',
        `export const load = () => import('@nextrush/types').then((m) => m);\n`
      );
      write(
        root,
        'packages/demo/dist/bad.js',
        `import { HTTP_METHODS } from '@nextrush/types';\nexport { HTTP_METHODS };\n`
      );
      write(
        root,
        'packages/demo/dist/good.js',
        `// erased type import from '@nextrush/types'\nexport const ok = true;\n`
      );
      write(
        root,
        'packages/demo/src/__tests__/ignored.test.ts',
        `import { HTTP_METHODS } from '@nextrush/types';\nexport { HTTP_METHODS };\n`
      );

      const violations = checkTypesPurity(root);
      expect(violations.some((v) => v.file === 'packages/demo/src/good.ts')).toBe(false);
      expect(violations.some((v) => v.file === 'packages/demo/dist/good.js')).toBe(false);
      expect(violations.some((v) => v.file === 'packages/demo/src/__tests__/ignored.test.ts')).toBe(false);
      for (const badFile of [
        'packages/demo/src/bad-named.ts',
        'packages/demo/src/bad-default.ts',
        'packages/demo/src/bad-side-effect.ts',
        'packages/demo/src/bad-reexport.ts',
        'packages/demo/src/bad-star-reexport.ts',
        'packages/demo/src/bad-dynamic.ts',
        'packages/demo/src/bad-dynamic-then.ts',
        'packages/demo/dist/bad.js',
      ]) {
        expect(
          violations.some((v) => v.rule === 'types-purity' && v.file === badFile),
          `Expected types-purity violation for ${badFile}`
        ).toBe(true);
      }
    });
  });

  it('flags workspace deps with zero non-test source imports, including multiline imports as used', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/demo/package.json',
        JSON.stringify({
          name: '@nextrush/demo',
          dependencies: {
            '@nextrush/types': 'workspace:^',
            '@nextrush/core': 'workspace:^',
          },
        })
      );
      write(
        root,
        'packages/demo/src/index.ts',
        `import {\n  type Context\n} from '@nextrush/types';\nexport type C = Context;\n`
      );
      write(root, 'packages/demo/src/__tests__/x.test.ts', `import '@nextrush/core';\n`);
      const violations = checkUnusedWorkspaceDeps(root);
      expect(violations.some((v) => v.detail.includes('"@nextrush/core"'))).toBe(true);
      expect(violations.some((v) => v.detail.includes('"@nextrush/types"'))).toBe(false);
    });
  });

  it('flags workspace devDependencies with zero imports across src including tests', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/demo/package.json',
        JSON.stringify({
          name: '@nextrush/demo',
          dependencies: { '@nextrush/types': 'workspace:^' },
          devDependencies: {
            '@nextrush/router': 'workspace:*',
            '@nextrush/core': 'workspace:*',
          },
        })
      );
      write(root, 'packages/demo/src/index.ts', `import type { Context } from '@nextrush/types';\nexport type C = Context;\n`);
      write(root, 'packages/demo/src/__tests__/x.test.ts', `import { createApp } from '@nextrush/core';\n`);
      const violations = checkUnusedWorkspaceDeps(root);
      expect(violations.some((v) => v.detail.includes('devDependency "@nextrush/router"'))).toBe(true);
      expect(violations.some((v) => v.detail.includes('devDependency "@nextrush/core"'))).toBe(false);
    });
  });

  it('counts side-effect imports and bench scripts as workspace-devDep usage', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/demo/package.json',
        JSON.stringify({
          name: '@nextrush/demo',
          dependencies: { '@nextrush/types': 'workspace:^' },
          devDependencies: {
            '@nextrush/class': 'workspace:*',
            '@nextrush/router': 'workspace:*',
          },
        })
      );
      write(root, 'packages/demo/src/index.ts', `import type { Context } from '@nextrush/types';\nexport type C = Context;\n`);
      write(root, 'packages/demo/bench/cold.mjs', `import '@nextrush/class';\n`);
      const violations = checkUnusedWorkspaceDeps(root);
      expect(violations.some((v) => v.detail.includes('devDependency "@nextrush/class"'))).toBe(false);
      expect(violations.some((v) => v.detail.includes('devDependency "@nextrush/router"'))).toBe(true);
    });
  });

  it('flags duplicate helper definitions across packages and points to current owners', () => {
    withTempRepo((root) => {
      write(root, 'packages/a/src/one.ts', 'export function hasCtlChar(value: string): boolean { return false; }\n');
      write(root, 'packages/b/src/two.ts', 'function hasCtlChar(value: string): boolean { return true; }\n');
      const violations = checkDuplicateHelpers(root);
      expect(violations.some((v) => v.detail.includes('"hasCtlChar"'))).toBe(true);
      expect(violations.some((v) => v.detail.includes('@nextrush/shared'))).toBe(false);
      expect(violations.some((v) => v.detail.includes('@nextrush/http-codec'))).toBe(true);
    });
  });

  it('enforces types → foundation → core → adapter layer direction', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/types/package.json',
        JSON.stringify({ name: '@nextrush/types', dependencies: { '@nextrush/core': 'workspace:^' } })
      );
      write(
        root,
        'packages/http-codec/package.json',
        JSON.stringify({
          name: '@nextrush/http-codec',
          dependencies: { '@nextrush/types': 'workspace:^', '@nextrush/router': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/core/package.json',
        JSON.stringify({ name: '@nextrush/core', dependencies: { '@nextrush/adapter-node': 'workspace:^' } })
      );
      write(root, 'packages/router/package.json', JSON.stringify({ name: '@nextrush/router' }));
      write(root, 'packages/adapters/node/package.json', JSON.stringify({ name: '@nextrush/adapter-node' }));
      const violations = checkLayerDirection(root);
      expect(violations.some((v) => v.file.includes('packages/types/') && v.detail.includes('0 workspace'))).toBe(
        true
      );
      expect(violations.some((v) => v.file.includes('packages/http-codec/') && v.detail.includes('@nextrush/router'))).toBe(
        true
      );
      expect(
        violations.some((v) => v.file.includes('packages/core/') && v.detail.includes('@nextrush/adapter-node'))
      ).toBe(true);
    });
  });

  it('forbids middleware packages from depending on @nextrush/stage across all four dep fields', () => {
    withTempRepo((root) => {
      write(root, 'packages/stage/package.json', JSON.stringify({ name: '@nextrush/stage' }));
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
        write(
          root,
          `packages/middleware/mw-${field}/package.json`,
          JSON.stringify({
            name: `@nextrush/mw-${field}`,
            [field]: { '@nextrush/stage': 'workspace:*' },
          })
        );
      }
      const violations = checkLayerDirection(root);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
        expect(
          violations.some(
            (v) =>
              v.rule === 'layer-direction' &&
              v.file === `packages/middleware/mw-${field}/package.json` &&
              v.detail.includes('@nextrush/stage') &&
              v.detail.includes('@nextrush/stage-meta')
          )
        ).toBe(true);
      }
    });
  });

  it('enforces LOC budgets for packages/http-codec/src and packages/schema/src excluding __tests__', () => {
    withTempRepo((root) => {
      const lines = (n: number): string => `${Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
      write(root, 'packages/http-codec/src/a.ts', lines(1000));
      write(root, 'packages/http-codec/src/b.ts', lines(600));
      write(root, 'packages/http-codec/src/__tests__/big.test.ts', lines(500));
      write(root, 'packages/schema/src/index.ts', lines(250));
      write(root, 'packages/schema/src/__tests__/big.test.ts', lines(400));
      expect(checkLocBudgets(root)).toEqual([]);

      write(root, 'packages/http-codec/src/extra.ts', 'export const overflow = true;\n');
      write(root, 'packages/schema/src/extra.ts', 'export const overflow = true;\n');
      const violations = checkLocBudgets(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'loc-budget' &&
            v.file === 'packages/http-codec/src' &&
            v.detail.includes('1601') &&
            v.detail.includes('1600')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'loc-budget' &&
            v.file === 'packages/schema/src' &&
            v.detail.includes('251') &&
            v.detail.includes('250')
        )
      ).toBe(true);
    });
  });

  it('forbids middleware packages from depending on @nextrush/runtime', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/middleware/cookies/package.json',
        JSON.stringify({
          name: '@nextrush/cookies',
          dependencies: { '@nextrush/runtime': 'workspace:^' },
        })
      );
      write(root, 'packages/runtime/package.json', JSON.stringify({ name: '@nextrush/runtime' }));
      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file.includes('packages/middleware/cookies/') &&
            v.detail.includes('@nextrush/runtime')
        )
      ).toBe(true);
    });
  });

  it('flags undeclared @nextrush/* and nextrush imports in apps/*', () => {
    withTempRepo((root) => {
      write(
        root,
        'apps/benchmark/package.json',
        JSON.stringify({
          name: 'nextrush-benchmark',
          devDependencies: {
            '@nextrush/core': 'workspace:*',
          },
        })
      );
      write(
        root,
        'apps/benchmark/src/good.mjs',
        `import { createApp } from '@nextrush/core';\nexport { createApp };\n`
      );
      write(
        root,
        'apps/benchmark/src/bad.mjs',
        [
          `import { cors } from '@nextrush/cors';`,
          `import { createApp } from 'nextrush';`,
          `import { load } from '@nextrush/adapter-deno/subpath';`,
          `export { cors, createApp, load };`,
        ].join('\n')
      );
      const violations = checkAppsBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'apps-undeclared-workspace-import' &&
            v.file.includes('apps/benchmark/src/bad.mjs') &&
            v.detail.includes('@nextrush/cors')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'apps-undeclared-workspace-import' &&
            v.file.includes('apps/benchmark/src/bad.mjs') &&
            v.detail.includes('"nextrush"')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'apps-undeclared-workspace-import' &&
            v.file.includes('apps/benchmark/src/bad.mjs') &&
            v.detail.includes('@nextrush/adapter-deno')
        )
      ).toBe(true);
      expect(violations.some((v) => v.file.includes('apps/benchmark/src/good.mjs'))).toBe(false);
    });
  });

  it('flags relative imports crossing from apps/* into packages/*/dist/*', () => {
    withTempRepo((root) => {
      write(
        root,
        'apps/benchmark/package.json',
        JSON.stringify({ name: 'nextrush-benchmark' })
      );
      write(
        root,
        'apps/benchmark/suites/alloc/gate.mjs',
        [
          `import { createRouter } from '../../../../packages/router/dist/index.js';`,
          `import { parseCookies } from '../../../../packages/middleware/cookies/dist/index.js';`,
          `import { helper } from './local.js';`,
          `export { createRouter, parseCookies, helper };`,
        ].join('\n')
      );
      const violations = checkAppsBoundaries(root);
      expect(
        violations.filter((v) => v.rule === 'apps-relative-dist-import').length
      ).toBe(2);
      expect(violations.some((v) => v.detail.includes('./local.js'))).toBe(false);
    });
  });

  it('flags relative imports from apps/* into package sources and root scripts', () => {
    withTempRepo((root) => {
      write(root, 'apps/benchmark/package.json', JSON.stringify({ name: 'nextrush-benchmark' }));
      write(
        root,
        'apps/benchmark/src/internal-imports.mjs',
        [
          `import { createRouter } from '../../../packages/router/src/index.ts';`,
          `import { helper } from '../../../scripts/shared/helper.ts';`,
          `export { createRouter, helper };`,
        ].join('\n')
      );

      const violations = checkAppsBoundaries(root).filter((v) => v.rule === 'apps-relative-internal-import');
      expect(violations).toHaveLength(2);
      expect(violations.some((v) => v.detail.includes('packages/router/src/index.ts'))).toBe(true);
      expect(violations.some((v) => v.detail.includes('scripts/shared/helper.ts'))).toBe(true);
    });
  });

  it('detects workspace cycles that include development dependencies', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/a/package.json',
        JSON.stringify({ name: '@nextrush/a', devDependencies: { '@nextrush/b': 'workspace:*' } })
      );
      write(
        root,
        'packages/b/package.json',
        JSON.stringify({ name: '@nextrush/b', dependencies: { '@nextrush/a': 'workspace:*' } })
      );

      const violations = checkWorkspaceCycles(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]?.rule).toBe('no-workspace-cycles');
      expect(violations[0]?.detail).toContain('@nextrush/a -> @nextrush/b -> @nextrush/a');
    });
  });

  it('ignores docs code examples inside string literals, template literals, and comments in apps/*', () => {
    withTempRepo((root) => {
      write(
        root,
        'apps/website/package.json',
        JSON.stringify({
          name: 'website',
          devDependencies: { '@nextrush/openapi': 'workspace:*' },
        })
      );
      write(
        root,
        'apps/website/src/example.tsx',
        [
          `// import { bad } from '@nextrush/secret';`,
          `/* import { bad2 } from '../../../../packages/core/dist/index.js'; */`,
          `import { generateDocument } from '@nextrush/openapi';`,
          `const snippet = ['import { cors } from "@nextrush/cors";', 'app.use(cors());'];`,
          'const source = `import { createApp, listen } from "nextrush";\\nconst p = "../../../../packages/router/dist/index.js";`;',
          `const callArg = loadPkg('packages/core/dist/index.js');`,
          `export { generateDocument, snippet, source, callArg };`,
        ].join('\n')
      );
      write(
        root,
        'apps/website/public/examples/standalone/package.json',
        JSON.stringify({ name: 'standalone-example' })
      );
      write(
        root,
        'apps/website/public/examples/standalone/src/index.js',
        `import { createApp } from 'nextrush';\nexport { createApp };\n`
      );
      const violations = checkAppsBoundaries(root);
      expect(violations).toEqual([]);
    });
  });

  it('rejects middleware packages depending on @nextrush/runtime in devDependencies or optionalDependencies', () => {
    withTempRepo((root) => {
      write(root, 'packages/runtime/package.json', JSON.stringify({ name: '@nextrush/runtime' }));
      write(
        root,
        'packages/middleware/foo/package.json',
        JSON.stringify({
          name: '@nextrush/foo',
          devDependencies: { '@nextrush/runtime': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/middleware/bar/package.json',
        JSON.stringify({
          name: '@nextrush/bar',
          optionalDependencies: { '@nextrush/runtime': 'workspace:*' },
        })
      );
      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/middleware/foo/package.json' &&
            v.detail.includes('@nextrush/runtime')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/middleware/bar/package.json' &&
            v.detail.includes('@nextrush/runtime')
        )
      ).toBe(true);
    });
  });

  it('fails closed when a workspace manifest is missing from the test-typing ledger', () => {
    withTempRepo((root) => {
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/demo',
              dir: 'packages/demo',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );
      write(root, 'packages/demo/package.json', JSON.stringify({ name: '@nextrush/demo' }));
      write(root, 'packages/demo/tsconfig.json', JSON.stringify({ include: ['src/**/*.ts'] }));
      write(root, 'packages/unclassified/package.json', JSON.stringify({ name: '@nextrush/unclassified' }));

      const violations = checkTestTypingLedger(root);
      expect(
        violations.some(
          (violation) =>
            violation.rule === 'test-typing-ledger' &&
            violation.file === 'packages/unclassified/package.json' &&
            violation.detail.includes('is not classified')
        )
      ).toBe(true);
    });
  });

  it('classifies a package as excluded-in-tsconfig when include omits out-of-src test files', () => {
    withTempRepo((root) => {
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/conformance-demo',
              dir: 'packages/conformance-demo',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );
      write(
        root,
        'packages/conformance-demo/package.json',
        JSON.stringify({ name: '@nextrush/conformance-demo' })
      );
      write(
        root,
        'packages/conformance-demo/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist'] })
      );
      write(root, 'packages/conformance-demo/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/conformance-demo/bun-runner/foo.test.ts', 'export {};\n');

      const violations = checkTestTypingLedger(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]?.rule).toBe('test-typing-ledger');
      expect(violations[0]?.detail).toContain('"excludesTestsInTsconfig":true');
      expect(violations[0]?.detail).toContain('"status":"excluded-in-tsconfig"');
    });
  });

  it('classifies a package as typechecked-with-src when include covers all test files', () => {
    withTempRepo((root) => {
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/covered-demo',
              dir: 'packages/covered-demo',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );
      write(
        root,
        'packages/covered-demo/package.json',
        JSON.stringify({ name: '@nextrush/covered-demo' })
      );
      write(
        root,
        'packages/covered-demo/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist'] })
      );
      write(root, 'packages/covered-demo/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/covered-demo/src/__tests__/foo.test.ts', 'export {};\n');

      expect(checkTestTypingLedger(root)).toEqual([]);
    });
  });

  it('rejects upward workspace devDependencies across canonical package layers', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/errors/package.json',
        JSON.stringify({
          name: '@nextrush/errors',
          devDependencies: { '@nextrush/core': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          devDependencies: { '@nextrush/ax': 'workspace:^' },
        })
      );
      write(root, 'packages/core/package.json', JSON.stringify({ name: '@nextrush/core' }));
      write(root, 'packages/ax/package.json', JSON.stringify({ name: '@nextrush/ax' }));
      write(
        root,
        'packages/middleware/compression/package.json',
        JSON.stringify({
          name: '@nextrush/compression',
          devDependencies: { '@nextrush/adapter-node': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/adapters/node/package.json',
        JSON.stringify({ name: '@nextrush/adapter-node' })
      );
      write(
        root,
        'packages/telemetry/package.json',
        JSON.stringify({
          name: '@nextrush/telemetry',
          devDependencies: { '@nextrush/adapter-node': 'workspace:^' },
        })
      );

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/errors/package.json' &&
            v.detail.includes('@nextrush/core') &&
            v.detail.includes('devDependencies')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('@nextrush/ax') &&
            v.detail.includes('devDependencies')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/middleware/compression/package.json' &&
            v.detail.includes('@nextrush/adapter-node') &&
            v.detail.includes('devDependencies')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/telemetry/package.json' &&
            v.detail.includes('@nextrush/adapter-node') &&
            v.detail.includes('devDependencies')
        )
      ).toBe(true);
    });
  });

  it('rejects upward workspace dependencies across peerDependencies and optionalDependencies', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/stage-meta/package.json',
        JSON.stringify({
          name: '@nextrush/stage-meta',
          peerDependencies: { '@nextrush/core': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/cls/package.json',
        JSON.stringify({
          name: '@nextrush/cls',
          optionalDependencies: { '@nextrush/class': 'workspace:^' },
        })
      );
      write(root, 'packages/core/package.json', JSON.stringify({ name: '@nextrush/core' }));
      write(root, 'packages/class/package.json', JSON.stringify({ name: '@nextrush/class' }));

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/stage-meta/package.json' &&
            v.detail.includes('@nextrush/core') &&
            v.detail.includes('peerDependencies')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/cls/package.json' &&
            v.detail.includes('@nextrush/class') &&
            v.detail.includes('optionalDependencies')
        )
      ).toBe(true);
    });
  });

  it('allows same-layer, downward, and private integration workspace dependencies', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          dependencies: { '@nextrush/types': 'workspace:*' },
          devDependencies: { '@nextrush/di': 'workspace:*' },
        })
      );
      write(root, 'packages/di/package.json', JSON.stringify({ name: '@nextrush/di' }));
      write(
        root,
        'packages/middleware/security/package.json',
        JSON.stringify({
          name: '@nextrush/security',
          dependencies: { '@nextrush/helmet': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/middleware/helmet/package.json',
        JSON.stringify({ name: '@nextrush/helmet' })
      );
      write(
        root,
        'packages/nextrush/package.json',
        JSON.stringify({
          name: 'nextrush',
          devDependencies: { '@nextrush/adapter-nextjs': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/adapters/nextjs/package.json',
        JSON.stringify({ name: '@nextrush/adapter-nextjs' })
      );
      write(
        root,
        'packages/integration-tests/package.json',
        JSON.stringify({
          name: '@nextrush/integration-tests',
          private: true,
          devDependencies: {
            '@nextrush/router': 'workspace:*',
            '@nextrush/core': 'workspace:*',
            '@nextrush/adapter-node': 'workspace:*',
          },
        })
      );
      write(root, 'packages/core/package.json', JSON.stringify({ name: '@nextrush/core' }));
      write(
        root,
        'packages/adapters/node/package.json',
        JSON.stringify({ name: '@nextrush/adapter-node' })
      );

      expect(checkLayerDirection(root)).toEqual([]);
    });
  });

  it('fails closed when a non-private package under packages/ is missing from the layer map', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/mystery/package.json',
        JSON.stringify({ name: '@nextrush/mystery' })
      );

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/mystery/package.json' &&
            v.detail.includes('missing from the canonical layer map')
        )
      ).toBe(true);
    });
  });

  it('rejects non-private packages depending on private workspace packages across all dep fields', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/integration-tests/package.json',
        JSON.stringify({ name: '@nextrush/integration-tests', private: true })
      );
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          devDependencies: { '@nextrush/integration-tests': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/core/package.json',
        JSON.stringify({
          name: '@nextrush/core',
          dependencies: { '@nextrush/integration-tests': 'workspace:*' },
        })
      );

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('@nextrush/integration-tests') &&
            v.detail.includes('devDependencies')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/core/package.json' &&
            v.detail.includes('@nextrush/integration-tests') &&
            v.detail.includes('dependencies')
        )
      ).toBe(true);
    });
  });

  it('forbids @nextrush/shared workspace packages and dependencies across all four dep fields', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/types/package.json',
        JSON.stringify({
          name: '@nextrush/types',
          devDependencies: { '@nextrush/shared': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/shared/package.json',
        JSON.stringify({
          name: '@nextrush/shared',
          private: true,
        })
      );
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
        write(
          root,
          `packages/consumer-${field}/package.json`,
          JSON.stringify({
            name: `@nextrush/consumer-${field}`,
            private: true,
            [field]: { '@nextrush/shared': '^1.0.0' },
          })
        );
      }

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/types/package.json' &&
            v.detail.includes('0 workspace deps') &&
            v.detail.includes('@nextrush/shared')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/shared/package.json' &&
            v.detail.includes('@nextrush/shared') &&
            v.detail.includes('forbidden')
        )
      ).toBe(true);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
        expect(
          violations.some(
            (v) =>
              v.rule === 'layer-direction' &&
              v.file === `packages/consumer-${field}/package.json` &&
              v.detail.includes('@nextrush/shared') &&
              v.detail.includes(field)
          )
        ).toBe(true);
      }
    });
  });

  it('emits exactly one layer-direction violation for a core to adapter edge', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/core/package.json',
        JSON.stringify({
          name: '@nextrush/core',
          dependencies: { '@nextrush/adapter-node': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/adapters/node/package.json',
        JSON.stringify({ name: '@nextrush/adapter-node' })
      );

      const coreViolations = checkLayerDirection(root).filter(
        (v) =>
          v.rule === 'layer-direction' &&
          v.file === 'packages/core/package.json' &&
          v.detail.includes('@nextrush/adapter-node')
      );
      expect(coreViolations).toHaveLength(1);
    });
  });

  it('rejects any workspace package whose tsconfig.json excludes tests', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'bun check --no-script', lint: 'oxlint src' },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist', '**/__tests__/**'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/router/src/__tests__/router.test.ts', 'export {};\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/tsconfig.json' &&
            v.detail.toLowerCase().includes('exclude')
        )
      ).toBe(true);
    });
  });

  it('rejects any workspace package whose typecheck script uses tsconfig.build.json', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'tsc --noEmit -p tsconfig.build.json', lint: 'oxlint src' },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('tsconfig.build.json')
        )
      ).toBe(true);
    });
  });

  it('rejects any workspace package whose lint script ignores test files', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'bun check --no-script', lint: "oxlint src --ignore-pattern '**/__tests__/**'" },
        })
      );
      write(
        root,
        'packages/core/package.json',
        JSON.stringify({
          name: '@nextrush/core',
          scripts: { typecheck: 'bun check --no-script', lint: "oxlint src --ignore-pattern '**/*.test.ts'" },
        })
      );
      write(
        root,
        'packages/runtime/package.json',
        JSON.stringify({
          name: '@nextrush/runtime',
          scripts: { typecheck: 'bun check --no-script', lint: "oxlint src --ignore-pattern '**/*.spec.ts'" },
        })
      );
      for (const name of ['router', 'core', 'runtime']) {
        write(
          root,
          `packages/${name}/tsconfig.json`,
          JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist'] })
        );
        write(root, `packages/${name}/src/index.ts`, 'export const ok = true;\n');
      }
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: ['router', 'core', 'runtime'].map((name) => ({
            name: `@nextrush/${name}`,
            dir: `packages/${name}`,
            hasTsconfig: true,
            excludesTestsInTsconfig: false,
            hasTestTsconfig: false,
            status: 'typechecked-with-src',
          })),
        })
      );

      const violations = validateArchitectureBoundaries(root);
      for (const name of ['router', 'core', 'runtime']) {
        expect(
          violations.some(
            (v) =>
              v.rule === 'test-typing-ledger' &&
              v.file === `packages/${name}/package.json` &&
              v.detail.includes('--ignore-pattern')
          )
        ).toBe(true);
      }
    });
  });

  it('rejects any ledger entry claiming excludesTestsInTsconfig: true or status: excluded-in-tsconfig', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'bun check --no-script', lint: 'oxlint src' },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['node_modules', 'dist'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: true,
              hasTestTsconfig: false,
              status: 'excluded-in-tsconfig',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'scripts/package-test-typing-ledger.json' &&
            v.detail.includes('excludesTestsInTsconfig: true')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'scripts/package-test-typing-ledger.json' &&
            v.detail.includes('excluded-in-tsconfig')
        )
      ).toBe(true);
    });
  });

  it('rejects scripts.lint that omits a directory containing package test files', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'bun check --no-script', lint: 'oxlint src' },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts', 'extra-runner/**/*.ts'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/router/extra-runner/smoke.test.ts', 'export const t = 1;\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('extra-runner')
        )
      ).toBe(true);
    });
  });

  it('rejects scripts.typecheck targeting any alternate tsconfig that excludes tests or missing scripts', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'tsc -p tsconfig.src.json --noEmit', lint: 'true' },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'] })
      );
      write(
        root,
        'packages/router/tsconfig.src.json',
        JSON.stringify({ include: ['src/**/*.ts'], exclude: ['src/__tests__'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/router/src/__tests__/ok.test.ts', 'export const t = 1;\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('tsconfig.src.json')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('scripts.lint')
        )
      ).toBe(true);
    });
  });

  it('rejects scripts.lint using --ignore-path or ignoring tests/ directories', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: {
            typecheck: 'bun check --no-script',
            lint: "oxlint src --ignore-path .lintignore --ignore-pattern '**/tests/**'",
          },
        })
      );
      write(
        root,
        'packages/router/tsconfig.json',
        JSON.stringify({ include: ['src/**/*.ts'] })
      );
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');
      write(root, 'packages/router/src/tests/ok.test.ts', 'export const t = 1;\n');
      write(
        root,
        'scripts/package-test-typing-ledger.json',
        JSON.stringify({
          version: 1,
          packages: [
            {
              name: '@nextrush/router',
              dir: 'packages/router',
              hasTsconfig: true,
              excludesTestsInTsconfig: false,
              hasTestTsconfig: false,
              status: 'typechecked-with-src',
            },
          ],
        })
      );

      const violations = validateArchitectureBoundaries(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('--ignore-path')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'packages/router/package.json' &&
            v.detail.includes('**/tests/**')
        )
      ).toBe(true);
    });
  });

  it('collects require calls that follow import.meta, dynamic import(expr), or object key import without semicolons', () => {
    const cases = [
      `import.meta.url\nconst x = require('../../../packages/router/dist/index.js')\nimport { y } from './other.js';\nexport { x, y };`,
      `const mod = await import(spec)\nconst x = require('../../../packages/router/dist/index.js')\nimport { y } from './other.js';\nexport { mod, x, y };`,
      `const o = { import: 1 }\nconst x = require('../../../packages/router/dist/index.js')\nimport { y } from './other.js';\nexport { o, x, y };`,
    ];
    for (const source of cases) {
      expect(collectRealImportSpecifiers(source)).toEqual(
        new Set(['../../../packages/router/dist/index.js', './other.js'])
      );
    }
  });

  it('fails closed in checkUniversalTestTypingAndLint when ledger JSON is malformed', () => {
    withTempRepo((root) => {
      write(root, 'scripts/package-test-typing-ledger.json', '{ invalid json');
      write(
        root,
        'packages/router/package.json',
        JSON.stringify({
          name: '@nextrush/router',
          scripts: { typecheck: 'bun check --no-script', lint: 'oxlint src' },
        })
      );
      write(root, 'packages/router/tsconfig.json', JSON.stringify({ include: ['src/**/*.ts'] }));
      write(root, 'packages/router/src/index.ts', 'export const ok = true;\n');

      const violations = checkUniversalTestTypingAndLint(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'test-typing-ledger' &&
            v.file === 'scripts/package-test-typing-ledger.json'
        )
      ).toBe(true);
    });
  });

  it('rejects runtime import/export disguises involving type identifier, import options, and value-position typeof import', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(
        root,
        'packages/types/src/bad-type-as.ts',
        'export { type as Foo } from "./runtime";\n'
      );
      write(
        root,
        'packages/types/src/bad-unique-init.ts',
        'export declare const X: unique symbol = Symbol("x");\n'
      );
      write(
        root,
        'packages/types/src/good-type-as-as.ts',
        'export { type as as Bar } from "./other";\n'
      );
      write(
        root,
        'packages/demo/package.json',
        JSON.stringify({ name: '@nextrush/demo' })
      );
      write(
        root,
        'packages/demo/src/bad-default-type.ts',
        `import type from '@nextrush/types';\nexport { type };\n`
      );
      write(
        root,
        'packages/demo/src/bad-named-type-as.ts',
        `import { type as foo } from '@nextrush/types';\nexport { foo };\n`
      );
      write(
        root,
        'packages/demo/src/bad-reexport-type-as.ts',
        `export { type as foo } from '@nextrush/types';\n`
      );
      write(
        root,
        'packages/demo/src/bad-dynamic-options.ts',
        `export const load = () => import('@nextrush/types', { with: { type: 'json' } });\n`
      );
      write(
        root,
        'packages/demo/src/bad-dynamic-trailing-comma.ts',
        `export const load = () => import('@nextrush/types',);\n`
      );
      write(
        root,
        'packages/demo/src/bad-runtime-typeof-import.ts',
        `export const t = typeof import('@nextrush/types').foo;\n`
      );
      write(
        root,
        'packages/demo/src/bad-default-and-named-type.ts',
        `import type, { Context } from '@nextrush/types';\nexport { type, Context };\n`
      );
      write(
        root,
        'packages/demo/src/bad-default-and-ns-type.ts',
        `import type, * as T from '@nextrush/types';\nexport { type, T };\n`
      );
      write(
        root,
        'packages/demo/src/bad-object-literal-typeof.ts',
        `export const o = { a: typeof import('@nextrush/types').foo };\n`
      );
      write(
        root,
        'packages/demo/src/bad-ternary-typeof.ts',
        `export const o = true ? 1 : typeof import('@nextrush/types').foo;\n`
      );
      write(
        root,
        'apps/demo/src/bad-tsx-import.tsx',
        `import { Context } from '@nextrush/types';\nexport const c = Context;\n`
      );
      write(
        root,
        'packages/demo/src/good-type-positions.ts',
        [
          `import { type as as Bar } from '@nextrush/types';`,
          `export type Alias = typeof import('@nextrush/types').foo;`,
          `export const typed: typeof import('@nextrush/types').foo = null as never;`,
          `export const union = (x: string | typeof import('@nextrush/types').foo) => x;`,
          `export type Generic<T extends typeof import('@nextrush/types').foo> = T;`,
          `export interface Shape { a: typeof import('@nextrush/types').foo }`,
          `export type ObjAlias = { a: typeof import('@nextrush/types').foo };`,
          `export type { Bar };`,
        ].join('\n')
      );

      const violations = checkTypesPurity(root);
      const flaggedFiles = [
        'packages/types/src/bad-type-as.ts',
        'packages/types/src/bad-unique-init.ts',
        'packages/demo/src/bad-default-type.ts',
        'packages/demo/src/bad-default-and-named-type.ts',
        'packages/demo/src/bad-default-and-ns-type.ts',
        'packages/demo/src/bad-named-type-as.ts',
        'packages/demo/src/bad-reexport-type-as.ts',
        'packages/demo/src/bad-dynamic-options.ts',
        'packages/demo/src/bad-dynamic-trailing-comma.ts',
        'packages/demo/src/bad-runtime-typeof-import.ts',
        'packages/demo/src/bad-object-literal-typeof.ts',
        'packages/demo/src/bad-ternary-typeof.ts',
        'apps/demo/src/bad-tsx-import.tsx',
      ];
      for (const file of flaggedFiles) {
        expect(
          violations.some((v) => v.rule === 'types-purity' && v.file === file),
          `Expected types-purity violation for ${file}`
        ).toBe(true);
      }
      expect(violations.some((v) => v.file === 'packages/types/src/good-type-as-as.ts')).toBe(false);
      expect(violations.some((v) => v.file === 'packages/demo/src/good-type-positions.ts')).toBe(false);
    });
  });

  it('checks packages/types/dist runtime artifacts, .mts/.cts sources, and apps/*/src runtime @nextrush/types imports', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(root, 'packages/types/dist/index.js', '// empty module\nexport {};\n');
      write(root, 'packages/types/dist/leaky.mjs', 'export const VALUE = 1;\n');
      write(root, 'packages/types/dist/legacy.cjs', 'module.exports = { ok: true };\n');
      write(root, 'packages/types/dist/symbols.js', 'export {};\n');
      write(root, 'packages/types/dist/symbols.d.ts', 'export declare const X: unique symbol;\n');
      write(root, 'packages/types/src/bad.mts', 'export const BAD_MTS = 1;\n');
      write(root, 'packages/types/src/bad.cts', 'export const BAD_CTS = 1;\n');

      write(root, 'packages/demo/package.json', JSON.stringify({ name: '@nextrush/demo' }));
      write(root, 'packages/demo/src/bad.mts', `import { foo } from '@nextrush/types';\nexport { foo };\n`);
      write(root, 'packages/demo/src/bad.cts', `import { foo } from '@nextrush/types';\nexport { foo };\n`);

      write(root, 'apps/web/package.json', JSON.stringify({ name: 'web' }));
      write(root, 'apps/web/src/bad.ts', `import { foo } from '@nextrush/types';\nexport { foo };\n`);
      write(root, 'apps/web/src/bad.mts', `import { foo } from '@nextrush/types';\nexport { foo };\n`);
      write(root, 'apps/web/src/good.ts', `import type { Context } from '@nextrush/types';\nexport type C = Context;\n`);

      const violations = checkTypesPurity(root);
      const flaggedFiles = [
        'packages/types/dist/leaky.mjs',
        'packages/types/dist/legacy.cjs',
        'packages/types/dist/symbols.js',
        'packages/types/dist/symbols.d.ts',
        'packages/types/src/bad.mts',
        'packages/types/src/bad.cts',
        'packages/demo/src/bad.mts',
        'packages/demo/src/bad.cts',
        'apps/web/src/bad.ts',
        'apps/web/src/bad.mts',
      ];
      for (const file of flaggedFiles) {
        expect(
          violations.some((v) => v.rule === 'types-purity' && v.file === file),
          `Expected types-purity violation for ${file}`
        ).toBe(true);
      }
      expect(violations.some((v) => v.file === 'packages/types/dist/index.js')).toBe(false);
      expect(violations.some((v) => v.file === 'apps/web/src/good.ts')).toBe(false);
    });
  });

  it('counts all non-test source file extensions toward LOC budgets', () => {
    withTempRepo((root) => {
      const lines = (n: number): string =>
        `${Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
      write(root, 'packages/schema/src/index.ts', lines(200));
      write(root, 'packages/schema/src/helper.mts', lines(51));
      write(root, 'packages/schema/src/__tests__/ignored.mts', lines(100));

      const violations = checkLocBudgets(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'loc-budget' &&
            v.file === 'packages/schema/src' &&
            v.detail.includes('251') &&
            v.detail.includes('250')
        )
      ).toBe(true);
    });
  });

  it('enforces the canonical five-layer downward-only DAG across all four dependency fields', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(root, 'packages/errors/package.json', JSON.stringify({ name: '@nextrush/errors' }));
      write(root, 'packages/stage/package.json', JSON.stringify({ name: '@nextrush/stage' }));
      write(root, 'packages/identity/auth/package.json', JSON.stringify({ name: '@nextrush/auth' }));
      write(root, 'packages/adapters/node/package.json', JSON.stringify({ name: '@nextrush/adapter-node' }));
      write(root, 'packages/nextrush/package.json', JSON.stringify({ name: 'nextrush' }));
      write(root, 'packages/unregistered/package.json', JSON.stringify({ name: '@nextrush/unregistered' }));

      write(
        root,
        'packages/core/package.json',
        JSON.stringify({
          name: '@nextrush/core',
          dependencies: { '@nextrush/auth': 'workspace:^' },
          devDependencies: { '@nextrush/adapter-node': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/adapters/edge/package.json',
        JSON.stringify({
          name: '@nextrush/adapter-edge',
          peerDependencies: { nextrush: 'workspace:^' },
        })
      );

      const violations = checkLayerDirection(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/core/package.json' &&
            v.detail.includes('(L2)') &&
            v.detail.includes('@nextrush/auth (L3)')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/core/package.json' &&
            v.detail.includes('(L2)') &&
            v.detail.includes('@nextrush/adapter-node (L4)')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/adapters/edge/package.json' &&
            v.detail.includes('(L4)') &&
            v.detail.includes('nextrush (L5)')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.rule === 'layer-direction' &&
            v.file === 'packages/unregistered/package.json' &&
            v.detail.includes('missing from the canonical layer map')
        )
      ).toBe(true);
    });
  });

  it('rejects pinned workspace:* in publishable dependencies, peerDependencies, and optionalDependencies while exempting devDependencies and private packages', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(
        root,
        'packages/http-codec/package.json',
        JSON.stringify({
          name: '@nextrush/http-codec',
          dependencies: { '@nextrush/types': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/identity/auth/package.json',
        JSON.stringify({
          name: '@nextrush/auth',
          dependencies: { '@nextrush/types': 'workspace:^' },
          peerDependencies: { '@nextrush/class': 'workspace:*' },
          optionalDependencies: { '@nextrush/cls': 'workspace:*' },
          devDependencies: { '@nextrush/core': 'workspace:*' },
        })
      );
      write(
        root,
        'packages/integration-tests/package.json',
        JSON.stringify({
          name: '@nextrush/integration-tests',
          private: true,
          dependencies: { '@nextrush/types': 'workspace:*' },
        })
      );

      const violations = validateArchitectureBoundaries(root).filter(
        (v) => (v.rule as string) === 'no-pinned-workspace-star'
      );
      expect(
        violations.some(
          (v) =>
            v.file === 'packages/http-codec/package.json' &&
            v.detail.includes('dependencies') &&
            v.detail.includes('@nextrush/types')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.file === 'packages/identity/auth/package.json' &&
            v.detail.includes('peerDependencies') &&
            v.detail.includes('@nextrush/class')
        )
      ).toBe(true);
      expect(
        violations.some(
          (v) =>
            v.file === 'packages/identity/auth/package.json' &&
            v.detail.includes('optionalDependencies') &&
            v.detail.includes('@nextrush/cls')
        )
      ).toBe(true);
      expect(violations.some((v) => v.detail.includes('devDependencies'))).toBe(false);
      expect(violations.some((v) => v.file === 'packages/integration-tests/package.json')).toBe(false);
    });
  });

});
