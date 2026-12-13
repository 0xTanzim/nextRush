import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { REPO_ROOT, ROOT_DIR } from '../../core/paths.js';

const OXLINT = join(REPO_ROOT, 'node_modules', '.bin', 'oxlint');

function lint(...targets) {
  return spawnSync(OXLINT, ['-c', join(ROOT_DIR, '.oxlintrc.json'), '-f', 'unix', ...targets], { cwd: ROOT_DIR, encoding: 'utf8' });
}

test('oxlint is installed, so the guard below cannot pass by not running', () => {
  assert.ok(existsSync(OXLINT), `${OXLINT} is missing`);
});

test('the package passes its own lint configuration', () => {
  const result = lint('scripts', 'src', 'suites', 'catalog');
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('the guard fails on a planted unused import and an undefined name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nextrush-lint-guard-'));
  const file = join(dir, 'planted.js');
  try {
    writeFileSync(file, "import { join } from 'node:path';\nexport const value = missingName;\n");
    const result = lint(file);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /'join' is imported but never used/);
    assert.match(result.stdout, /'missingName' is not defined/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
