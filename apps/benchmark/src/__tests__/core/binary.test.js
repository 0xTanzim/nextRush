import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

import { hasBinary } from '../../core/binary.js';
import { CODE_DIRS, ROOT_DIR } from '../../core/paths.js';

test('hasBinary finds a binary on PATH and reports a missing one', () => {
  assert.equal(hasBinary('node'), true);
  assert.equal(hasBinary('definitely-not-a-real-binary-xyz'), false);
});

test('hasBinary refuses a name that is not a plain command name, instead of handing it to a shell', () => {
  for (const name of ['node; echo pwned', '$(id)', 'a b', '', '../node', 'node\nwhoami', null, undefined]) {
    assert.equal(hasBinary(name), false, JSON.stringify(name));
  }
});

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (['node_modules', '.out', '.generated', 'results', '__tests__'].includes(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(js|mjs)$/.test(entry)) files.push(path);
  }
  return files;
}

test('binary lookup lives in one place: no other source shells out to `command -v`', () => {
  const offenders = CODE_DIRS.flatMap((dir) => sourceFiles(join(ROOT_DIR, dir)))
    .filter((file) => !file.endsWith(join('src', 'core', 'binary.js')))
    .filter((file) => readFileSync(file, 'utf8').includes('command -v'))
    .map((file) => relative(ROOT_DIR, file));
  assert.deepEqual(offenders, []);
});
