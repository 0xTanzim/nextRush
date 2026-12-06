import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { COMPARE_SCHEMA } from '../../gates/compare-runs.js';
import { EXIT } from '../../core/exit-codes.js';
import { ROOT_DIR } from '../../core/paths.js';

const root = mkdtempSync(join(tmpdir(), 'nextrush-compare-cli-'));
after(() => rmSync(root, { recursive: true, force: true }));

function writeRun(id, values) {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  writeFileSync(
    join(dir, 'results.json'),
    JSON.stringify({
      runId: id,
      tool: 'wrk',
      system: {},
      configuration: {},
      results: {
        fastify: {
          framework: 'Fastify',
          scenarios: {
            'hello-world': {
              concurrencyResults: {
                64: { stats: { mean, values }, invalid: false },
              },
            },
          },
        },
      },
    })
  );
}

writeRun('base', [99, 100, 101]);
writeRun('slower', [79, 80, 81]);
writeRun('same', [99, 100, 101]);

const run = (...args) =>
  spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/compare-runs.js'), '--results-dir', root, ...args], {
    encoding: 'utf8',
  });

test('compare --json writes one document naming both runs and the verdict per cell', () => {
  const result = run('--a', 'base', '--b', 'slower', '--json');
  const body = JSON.parse(result.stdout);

  assert.equal(result.status, EXIT.PASS);
  assert.equal(body.schema, COMPARE_SCHEMA);
  assert.equal(body.a.runId, 'base');
  assert.equal(body.cells[0].verdict, 'slower');
  assert.equal(result.stdout.trim().split('\n').length, 1);
});

test('compare --fail-on-slower exits 1 only when a cell is clearly slower', () => {
  assert.equal(run('--a', 'base', '--b', 'slower', '--fail-on-slower').status, EXIT.FAILURE);
  assert.equal(run('--a', 'base', '--b', 'same', '--fail-on-slower').status, EXIT.PASS);
});

test('compare accepts a directory path as well as a run id', () => {
  const result = run('--a', join(root, 'base'), '--b', join(root, 'same'), '--json');
  assert.equal(JSON.parse(result.stdout).summary.tie, 1);
});

test('compare names the missing run and how to list runs', () => {
  const result = run('--a', 'base', '--b', 'nope', '--json');
  const body = JSON.parse(result.stdout);

  assert.equal(result.status, EXIT.USAGE);
  assert.equal(body.error.code, 'E_RUN_NOT_FOUND');
  assert.match(body.error.message, /nope/);
  assert.ok(body.error.fix);
});

test('compare requires both --a and --b', () => {
  const result = run('--a', 'base', '--json');

  assert.equal(result.status, EXIT.USAGE);
  assert.equal(JSON.parse(result.stdout).error.code, 'E_COMPARE_ARGS');
});
