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

  it('flags template-literal Unix-only which lookups', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'scripts/tool.ts'),
        'import { spawnSync } from \'node:child_process\';\nconst ok = spawnSync(`which`, [\'codeql\']).status === 0;\n'
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'no-unix-which' && v.file === 'scripts/tool.ts')).toBe(true);
    });
  });

  it('flags fs.promises.mkdir with mode 0o700 without verification', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/cache.ts'),
        `import { mkdir } from 'node:fs/promises';\nexport async function init(dir: string) {\n  await mkdir(dir, { recursive: true, mode: 0o700 });\n}\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'verify-private-dir-mode' && v.file === 'packages/demo/src/cache.ts')).toBe(
        true
      );
    });
  });

  it('flags mkdir 0o700 when the only guard is in a comment', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/cache.ts'),
        `import { mkdirSync } from 'node:fs';\n// const st = lstatSync(dir); if ((st.mode & 0o077) !== 0) chmodSync(dir, 0o700);\nexport function init(dir: string) {\n  mkdirSync(dir, { recursive: true, mode: 0o700 });\n}\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'verify-private-dir-mode' && v.file === 'packages/demo/src/cache.ts')).toBe(
        true
      );
    });
  });

  it('flags writes through an aliased tmpdir() binding', () => {
    withTempFixtureRepo((root) => {
      writeFileSync(
        join(root, 'packages/demo/src/leak.ts'),
        `import { writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nconst d = tmpdir();\nwriteFileSync(join(d, 'leak.txt'), 'secret');\n`
      );
      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'no-shared-tmpdir-write' && v.file === 'packages/demo/src/leak.ts')).toBe(
        true
      );
    });
  });

  it('flags guard-bypass shapes: nested calls, multiline options, literal guard tokens, regex-state corruption, alias forms', () => {
    const cases: [string, string, string][] = [
      [
        'nested-join mkdir',
        'verify-private-dir-mode',
        `import { mkdirSync } from 'node:fs';\nimport { join } from 'node:path';\nexport function init(base: string) { mkdirSync(join(base, 'sub'), { recursive: true, mode: 0o700 }); }\n`,
      ],
      [
        'multiline options',
        'verify-private-dir-mode',
        `import { mkdirSync } from 'node:fs';\nexport function init(dir: string) {\n  mkdirSync(dir, {\n    recursive: true,\n    encoding: 'utf8',\n    flag: 'w',\n    timeout: 1000,\n    mode: 0o700,\n  });\n}\n`,
      ],
      [
        'guard tokens in string literal',
        'verify-private-dir-mode',
        `import { mkdirSync } from 'node:fs';\nconst note = 'lstatSync(dir) 0o077 chmodSync(dir, 0o700)';\nexport function init(dir: string) { mkdirSync(dir, { recursive: true, mode: 0o700 }); }\n`,
      ],
      [
        'return-regex backtick plus comment guard',
        'verify-private-dir-mode',
        "import { mkdirSync } from 'node:fs';\nexport function hasTick(s: string) { return /`/.test(s); }\n// const st = lstatSync(dir); if ((st.mode & 0o077) !== 0) chmodSync(dir, 0o700);\nexport function init(dir: string) { mkdirSync(dir, { recursive: true, mode: 0o700 }); }\n",
      ],
      [
        'dollar aliased tmpdir',
        'no-shared-tmpdir-write',
        `import { writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nconst $d = tmpdir();\nwriteFileSync(join($d, 'leak.txt'), 'secret');\n`,
      ],
      [
        'destructured tmpdir function alias',
        'no-shared-tmpdir-write',
        `import { writeFileSync } from 'node:fs';\nimport * as os from 'node:os';\nimport { join } from 'node:path';\nconst { tmpdir: t } = os;\nwriteFileSync(join(t(), 'leak.txt'), 'secret');\n`,
      ],
      [
        'member path.join tmpdir write',
        'no-shared-tmpdir-write',
        `import { writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport * as path from 'node:path';\nwriteFileSync(path.join(tmpdir(), 'leak.txt'), 'secret');\n`,
      ],
      [
        'multiline writeFileSync tmpdir write',
        'no-shared-tmpdir-write',
        `import { writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nwriteFileSync(\n  join(tmpdir(), 'leak.txt'),\n  'secret'\n);\n`,
      ],
    ];
    for (const [name, rule, content] of cases) {
      withTempFixtureRepo((root) => {
        writeFileSync(join(root, 'packages/demo/src/leak.ts'), content);
        const violations = findSecurityHygieneViolations(root);
        expect(violations.some((v) => v.rule === rule && v.file === 'packages/demo/src/leak.ts'), name).toBe(true);
      });
    }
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

  it('catches repeated past mistakes: Bun.deflateSync, unbounded request.arrayBuffer, ctx.headers.get, and bare DiskStorage writes', () => {
    withTempFixtureRepo((root) => {
      mkdirSync(join(root, 'packages/runtime/src'), { recursive: true });
      mkdirSync(join(root, 'packages/middleware/form-data/src/storage'), { recursive: true });
      mkdirSync(join(root, 'packages/create-nextrush/src/templates'), { recursive: true });

      writeFileSync(
        join(root, 'packages/demo/src/comp.ts'),
        `export function zip(buf: Uint8Array) { return Bun.deflateSync(buf); }\n`
      );
      writeFileSync(
        join(root, 'packages/runtime/src/bad-body.ts'),
        `export async function read(request: Request) { return request.arrayBuffer(); }\n`
      );
      writeFileSync(
        join(root, 'packages/create-nextrush/src/templates/bad.ts'),
        'export const tpl = `const auth = ctx.headers.get("authorization");`;\n'
      );
      writeFileSync(
        join(root, 'packages/middleware/form-data/src/storage/bad-disk.ts'),
        `import { writeFile } from 'node:fs/promises';\nexport async function save(p: string, d: Uint8Array) { await writeFile(p, d); }\n`
      );

      const violations = findSecurityHygieneViolations(root);
      expect(violations.some((v) => v.rule === 'no-bun-deflate-sync')).toBe(true);
      expect(violations.some((v) => v.rule === 'no-unbounded-request-arraybuffer')).toBe(true);
      expect(violations.some((v) => v.rule === 'no-raw-ctx-headers-get')).toBe(true);
      expect(violations.some((v) => v.rule === 'no-disk-write-without-nofollow')).toBe(true);
    });
  });
});
