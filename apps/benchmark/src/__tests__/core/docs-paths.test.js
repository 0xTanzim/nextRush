import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';

const DOCS = ['README.md', 'GUIDE.md', 'ARCHITECTURE.md', 'suites/dev-check/README.md'];
const PATH = /`((?:src|scripts|catalog|suites)\/[A-Za-z0-9_./-]+\.(?:m?js|json))`/g;

test('every source path the benchmark docs name in backticks exists', () => {
  const missing = [];
  for (const doc of DOCS) {
    const text = readFileSync(join(ROOT_DIR, doc), 'utf8');
    for (const [, path] of text.matchAll(PATH)) {
      if (path.includes('*') || path.includes('<')) continue;
      const base = doc.startsWith('suites/') ? join(ROOT_DIR, 'suites', 'dev-check') : ROOT_DIR;
      if (!existsSync(join(ROOT_DIR, path)) && !existsSync(join(base, path))) missing.push(`${doc}: ${path}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the docs name at least a dozen real paths, so an empty match cannot pass', () => {
  const text = DOCS.map((doc) => readFileSync(join(ROOT_DIR, doc), 'utf8')).join('\n');
  assert.ok([...text.matchAll(PATH)].length > 12);
});
