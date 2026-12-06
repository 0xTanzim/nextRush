import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { findBrokenRelativeImports } from '../layout-check.js';
import { CODE_DIRS, ROOT_DIR } from '../paths.js';

const scratch = mkdtempSync(join(tmpdir(), 'nextrush-layout-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('the layout directories exist and the pre-move directories are gone', () => {
  for (const dir of CODE_DIRS) assert.ok(existsSync(join(ROOT_DIR, dir)), `${dir}/ is missing`);
  for (const old of ['config', 'servers', 'scripts/lib', 'scripts/dev-check', 'scripts/alloc', 'scripts/integration']) {
    assert.ok(!existsSync(join(ROOT_DIR, old)), `${old}/ still exists; it moved in the layout change`);
  }
});

test('every relative import and export in the package resolves to a real file', () => {
  const broken = findBrokenRelativeImports(CODE_DIRS.map((dir) => join(ROOT_DIR, dir)));
  assert.deepEqual(broken, []);
});

test('the scanner reports a planted import that points at a file that does not exist', () => {
  mkdirSync(join(scratch, 'a'), { recursive: true });
  writeFileSync(join(scratch, 'a', 'real.js'), 'export const x = 1;\n');
  writeFileSync(
    join(scratch, 'a', 'user.js'),
    [
      "import { x } fr" + "om './real.js';",
      "import { y } fr" + "om './gone.js';",
      "export { z } fr" + "om '../missing/z.js';",
      "export const w = imp" + "ort('./real.js');",
      '',
    ].join('\n')
  );

  const broken = findBrokenRelativeImports([scratch]);

  assert.deepEqual(
    broken.map((b) => b.specifier),
    ['./gone.js', '../missing/z.js']
  );
  assert.ok(broken.every((b) => b.file.endsWith('user.js')));
});

test('the scanner inspects at least one file, so an empty scan cannot pass', () => {
  assert.ok(findBrokenRelativeImports.scanned(CODE_DIRS.map((dir) => join(ROOT_DIR, dir))) > 100);
});
