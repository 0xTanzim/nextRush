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

  it('passes cleanly across the live repository', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const violations = validateRepoV5Invariants(repoRoot);
    expect(violations).toEqual([]);
  });
});
