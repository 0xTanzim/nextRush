import { describe, expect, it } from 'bun:test';
import path from 'node:path';
import {
  checkV5InvariantsInSource,
  validateRepoV5Invariants,
} from '../validate-v5-invariants';

describe('validate-v5-invariants', () => {
  it('rejects @deprecated tags in non-test source files', () => {
    const violations = checkV5InvariantsInSource(
      'packages/core/src/example.ts',
      '/** @deprecated Use newFn */\nexport function oldFn() {}'
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('no-deprecated-tag');
  });

  it('rejects no-deprecated lint suppressions across packages', () => {
    const violations = checkV5InvariantsInSource(
      'packages/adapters/edge/src/__tests__/legacy.test.ts',
      '// oxlint-disable-next-line typescript/no-deprecated\ncreateHandler();'
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('no-deprecated-disable');
  });

  it('rejects unauthorized inline Symbol.for() outside canonical owner allowlist', () => {
    const violations = checkV5InvariantsInSource(
      'packages/middleware/cors/src/errors.ts',
      "const BRAND = Symbol.for('nextrush.error.v1');"
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('symbol-for-owner');
  });

  it('rejects node:* imports in portable packages', () => {
    const violations = checkV5InvariantsInSource(
      'packages/router/src/bad.ts',
      "import { readFile } from 'node:fs/promises';",
      { checkPortableNodeImport: true }
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('l1-node-import');
  });

  it('rejects bare Node built-in imports and unguarded process/Buffer globals in portable packages', () => {
    const bareImport = checkV5InvariantsInSource(
      'packages/router/src/bad-bare.ts',
      "import fs from 'fs';",
      { checkPortableNodeImport: true }
    );
    expect(bareImport.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const unguardedGlobal = checkV5InvariantsInSource(
      'packages/router/src/bad-global.ts',
      'export const env = process.env.NODE_ENV;',
      { checkPortableNodeImport: true }
    );
    expect(unguardedGlobal.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const guardedGlobal = checkV5InvariantsInSource(
      'packages/router/src/good-guarded.ts',
      "export const env = typeof process !== 'undefined' ? process.env.NODE_ENV : undefined;",
      { checkPortableNodeImport: true }
    );
    expect(guardedGlobal).toEqual([]);
  });

  it('does not let a distant process guard whitelist an unguarded process.env access', () => {
    const violations = checkV5InvariantsInSource(
      'packages/router/src/distant-guard.ts',
      "if (typeof process !== 'undefined') {}\nexport const env = process.env.NODE_ENV;",
      { checkPortableNodeImport: true }
    );
    expect(violations.some((v) => v.rule === 'l1-node-import')).toBe(true);
  });

  it('allows multi-statement and multiple process accesses inside an enclosing typeof process guard', () => {
    const validSnippets = [
      "export function f() {\n  if (typeof process !== 'undefined') {\n\n    return process.env.FOO;\n  }\n  return undefined;\n}",
      "export function f() {\n  if (typeof process !== 'undefined') {\n    const prefix = 'x';\n    return prefix + process.env.FOO;\n  }\n  return undefined;\n}",
      "export function f() {\n  if (typeof process !== 'undefined') {\n    const a = process.env.A;\n    const b = process.env.B;\n    return [a, b];\n  }\n  return [];\n}",
      "export function f() {\n  if (typeof process === 'undefined') return undefined;\n  return process.env.FOO;\n}",
    ];
    for (const snippet of validSnippets) {
      expect(
        checkV5InvariantsInSource('packages/router/src/valid-guard.ts', snippet, {
          checkPortableNodeImport: true,
        })
      ).toEqual([]);
    }
  });

  it('passes cleanly across the live repository', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const violations = validateRepoV5Invariants(repoRoot);
    expect(violations).toEqual([]);
  });
});
