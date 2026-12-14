import { describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findSecurityHygieneViolations } from '../validate-security-hygiene.js';

function withTempFixtureRepo(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'nr-sec-hygiene-'));
  try {
    mkdirSync(join(root, 'packages/demo/src'), { recursive: true });
    mkdirSync(join(root, 'scripts'), { recursive: true });
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('validate-security-hygiene', () => {
  it('flags Unix-only spawnSync/execSync("which", ...) lookups in scripts and packages', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'scripts/tool.ts'),
        `import { spawnSync } from 'node:child_process';\nconst ok = spawnSync('which', ['codeql']).status === 0;\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'no-unix-which' && v.file === 'scripts/tool.ts')).toBe(true);
    });
  });

  it('flags mkdirSync(..., { mode: 0o700 }) on existing/reused paths without permission/symlink verification', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/cache.ts'),
        `import { mkdirSync } from 'node:fs';\nexport function init(dir: string) {\n  mkdirSync(dir, { recursive: true, mode: 0o700 });\n}\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'verify-private-dir-mode' && v.file === 'packages/demo/src/cache.ts')).toBe(
        true
      );
    });
  });

  it('allows private dir creation using mkdtempSync or explicit lstatSync + mode mask verification', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/safe.ts'),
        `import { chmodSync, lstatSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export function safeTmp() {
  return mkdtempSync(join(tmpdir(), 'nr-'));
}
export function safePersistent(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if ((st.mode & 0o077) !== 0) chmodSync(dir, 0o700);
}
`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations).toEqual([]);
    });
  });

  it('flags direct writeFile/writeFileSync into tmpdir() outside mkdtempSync in non-test source', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/leak.ts'),
        `import { writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nwriteFileSync(join(tmpdir(), 'leak.txt'), 'secret');\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'no-shared-tmpdir-write' && v.file === 'packages/demo/src/leak.ts')).toBe(
        true
      );
    });
  });

  it('ignores test files and passes cleanly against the real NextRush workspace', () => {
    withTempFixtureRepo((root) => {
      mkdirSync(join(root, 'packages/demo/src/__tests__'), { recursive: true });
      writeFileSync(
        join(root, 'packages/demo/src/__tests__/ok.test.ts'),
        `spawnSync('which', ['bun']);\nwriteFileSync(join(tmpdir(), 'ok.txt'), 'test');\n`
      );
      expect(findSecurityHygieneViolations(root)).toEqual([]);
    });

    const repoRoot = resolve(import.meta.dir, '../..');
    expect(findSecurityHygieneViolations(repoRoot)).toEqual([]);
  });
});
