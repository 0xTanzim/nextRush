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

  it('rejects raw DeadlineScheduler registerArg/registerId calls outside deadline-scheduler.ts', () => {
    const bad = checkV5InvariantsInSource(
      'packages/adapters/node/src/adapter.ts',
      'const id = scheduler.registerArg(deadlineMs, cb, arg);'
    );
    expect(bad.some((v) => v.rule === 'deadline-raw-register')).toBe(true);

    const allowed = checkV5InvariantsInSource(
      'packages/runtime/src/deadline-scheduler.ts',
      'export function test(s: any) { return s.registerArg(1, () => {}, null); }'
    );
    expect(allowed.some((v) => v.rule === 'deadline-raw-register')).toBe(false);

    const safeTry = checkV5InvariantsInSource(
      'packages/adapters/node/src/adapter.ts',
      'const id = scheduler.tryRegisterArg(deadlineMs, cb, arg);'
    );
    expect(safeTry.some((v) => v.rule === 'deadline-raw-register')).toBe(false);
  });

  it('rejects Phase 3 analytics/anomaly symbols in production source files', () => {
    const bad = checkV5InvariantsInSource(
      'packages/observe/src/observe-endpoints.ts',
      'export function detectAnomalies(series: number[]) { return series; }'
    );
    expect(bad.some((v) => v.rule === 'phase3-boundary')).toBe(true);

    const commentOnly = checkV5InvariantsInSource(
      'packages/runtime/src/universal-context.ts',
      '// waitUntil can flush analytics beacons\nexport const ok = true;'
    );
    expect(commentOnly.some((v) => v.rule === 'phase3-boundary')).toBe(false);
  });

  it('rejects workflow-marker test filenames while allowing domain-named test files', () => {
    const flagged = [
      'packages/adapters/node/src/__tests__/wave3-foo.test.ts',
      'packages/runtime/src/__tests__/s2-signal-peek.test.ts',
      'packages/profiler/src/__tests__/m4-profiler-hardening.test.ts',
    ];
    for (const file of flagged) {
      const violations = checkV5InvariantsInSource(file, 'export const ok = true;');
      expect(violations.some((v) => v.rule === 'workflow-test-name')).toBe(true);
    }

    const allowed = [
      'packages/core/src/__tests__/sha256.test.ts',
      'packages/core/src/__tests__/stage-effects.test.ts',
      'packages/core/src/__tests__/compiler-phase-strict-passes.test.ts',
    ];
    for (const file of allowed) {
      const violations = checkV5InvariantsInSource(file, 'export const ok = true;');
      expect(violations.some((v) => v.rule === 'workflow-test-name')).toBe(false);
    }
  });

  it('passes cleanly across the live repository', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const violations = validateRepoV5Invariants(repoRoot);
    expect(violations).toEqual([]);
  });
});
