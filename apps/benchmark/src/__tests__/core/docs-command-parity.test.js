import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { REPO_ROOT, ROOT_DIR } from '../../core/paths.js';

const DOCS = [
  'README.md',
  'apps/benchmark/README.md',
  'apps/benchmark/GUIDE.md',
  'apps/benchmark/suites/dev-check/README.md',
  '.agents/skills/framework-profiling/SKILL.md',
  'docs/engineering/agent-evidence-and-tooling-guideline.md',
  'docs/engineering/tools-preference.md',
];

const BENCHMARK_SCRIPT = /pnpm (?:--filter nextrush-benchmark |--dir apps\/benchmark )?((?:bench|report|smoke|describe|doctor|dev-check|test:integration|benchmark)[\w:.-]*)/g;

const { scripts } = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'));

function documentedScripts(relativePath) {
  const file = join(REPO_ROOT, relativePath);
  if (!existsSync(file)) return [];
  const found = [];
  for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    for (const match of line.matchAll(BENCHMARK_SCRIPT)) found.push({ script: match[1].replace(/[.:]+$/, ''), line: index + 1 });
  }
  return found;
}

for (const doc of DOCS) {
  test(`${doc}: every documented benchmark script exists in apps/benchmark/package.json`, () => {
    const missing = documentedScripts(doc).filter(({ script }) => !(script in scripts));
    assert.deepEqual(
      missing.map(({ script, line }) => `${doc}:${line} pnpm ${script}`),
      [],
      'documented command does not exist'
    );
  });
}

test('the parity scan finds commands at all, so an empty result cannot pass silently', () => {
  const total = DOCS.flatMap(documentedScripts).length;
  assert.ok(total >= 10, `expected to scan at least 10 documented commands, found ${total}`);
});

test('FA14: no package script points a load tool at localhost, which can resolve to the wrong address family', () => {
  const offenders = Object.entries(scripts)
    .filter(([, command]) => /localhost/.test(command))
    .map(([name]) => name);
  assert.deepEqual(offenders, []);
  assert.ok(!('bench:mixed' in scripts), 'bench:mixed had no parity check or report and was removed');
});

test('bench:full runs the core suite by default and bench:full:all keeps the exhaustive sweep', () => {
  assert.match(scripts['bench:full'], /--profile full --suite core/);
  assert.match(scripts['bench:full:all'], /--profile full(?!.*--suite)/);
});
