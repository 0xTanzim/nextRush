import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkAppsBoundaries,
  checkDuplicateHelpers,
  checkLayerDirection,
  checkTestTypingLedger,
  checkTypesPurity,
  checkUnusedWorkspaceDeps,
  checkWorkspaceCycles,
  collectRealImportSpecifiers,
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

  it('flags runtime function exports under packages/types/src', () => {
    withTempRepo((root) => {
      write(root, 'packages/types/package.json', JSON.stringify({ name: '@nextrush/types' }));
      write(root, 'packages/types/src/utils.ts', 'export function escapeHtml(value: string): string { return value; }\n');
      write(root, 'packages/types/src/tokens.ts', 'export const HTTP_METHODS = ["GET"] as const;\n');
      const violations = checkTypesPurity(root);
      expect(violations.some((v) => v.rule === 'types-purity' && v.detail.includes('escapeHtml'))).toBe(true);
      expect(violations.some((v) => v.detail.includes('HTTP_METHODS'))).toBe(false);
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

  it('flags duplicate helper definitions across packages', () => {
    withTempRepo((root) => {
      write(root, 'packages/a/src/one.ts', 'export function hasCtlChar(value: string): boolean { return false; }\n');
      write(root, 'packages/b/src/two.ts', 'function hasCtlChar(value: string): boolean { return true; }\n');
      const violations = checkDuplicateHelpers(root);
      expect(violations.some((v) => v.detail.includes('"hasCtlChar"'))).toBe(true);
    });
  });

  it('enforces types → shared → core layer direction', () => {
    withTempRepo((root) => {
      write(
        root,
        'packages/types/package.json',
        JSON.stringify({ name: '@nextrush/types', dependencies: { '@nextrush/core': 'workspace:^' } })
      );
      write(
        root,
        'packages/shared/package.json',
        JSON.stringify({
          name: '@nextrush/shared',
          dependencies: { '@nextrush/types': 'workspace:^', '@nextrush/router': 'workspace:^' },
        })
      );
      write(
        root,
        'packages/core/package.json',
        JSON.stringify({ name: '@nextrush/core', dependencies: { '@nextrush/adapter-node': 'workspace:^' } })
      );
      write(root, 'packages/adapters/node/package.json', JSON.stringify({ name: '@nextrush/adapter-node' }));
      const violations = checkLayerDirection(root);
      expect(violations.some((v) => v.file.includes('packages/types/') && v.detail.includes('0 workspace'))).toBe(
        true
      );
      expect(violations.some((v) => v.file.includes('packages/shared/') && v.detail.includes('@nextrush/router'))).toBe(
        true
      );
      expect(
        violations.some((v) => v.file.includes('packages/core/') && v.detail.includes('@nextrush/adapter-node'))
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

});
