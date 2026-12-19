import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addNodePrefix } from './node-prefix.mjs';

async function withPackageDir(source, run) {
  const dir = await mkdtemp(join(tmpdir(), 'nextrush-node-prefix-'));
  try {
    await mkdir(join(dir, 'dist'), { recursive: true });
    await writeFile(join(dir, 'dist', 'index.js'), source);
    await run(dir);
    return await readFile(join(dir, 'dist', 'index.js'), 'utf-8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('prefixes bare builtin specifiers in static imports, subpaths and both quote styles', async () => {
  const out = await withPackageDir(
    "import { readFile } from 'fs/promises';\nimport { join } from \"path\";\nexport { sep } from 'path';\n",
    (dir) => addNodePrefix(dir)
  );

  assert.match(out, /from 'node:fs\/promises'/);
  assert.match(out, /from "node:path"/);
  assert.match(out, /from 'node:path'/);
});

test('prefixes require and dynamic import specifiers', async () => {
  const out = await withPackageDir(
    "const fs = require('fs');\nconst later = await import('crypto');\n",
    (dir) => addNodePrefix(dir)
  );

  assert.match(out, /require\('node:fs'\)/);
  assert.match(out, /import\('node:crypto'\)/);
});

test('leaves already-prefixed, relative and third-party specifiers untouched', async () => {
  const source =
    "import { readFile } from 'node:fs';\nimport { helper } from './helper.js';\nimport { x } from '@nextrush/types';\nimport { y } from 'tyndi';\n";
  const out = await withPackageDir(source, (dir) => addNodePrefix(dir));

  assert.equal(out, source);
});

test('leaves builtin-named identifiers and non-specifier strings untouched', async () => {
  const source = "const from = 'path';\nconst require = (id) => id;\nconst paths = ['fs', 'stream'];\n";
  const out = await withPackageDir(source, (dir) => addNodePrefix(dir));

  assert.equal(out, source);
});
