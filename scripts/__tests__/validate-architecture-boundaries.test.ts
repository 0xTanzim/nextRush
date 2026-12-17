import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkDuplicateHelpers,
  checkLayerDirection,
  checkTypesPurity,
  checkUnusedWorkspaceDeps,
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

});
