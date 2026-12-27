import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pickPort } from '../../src/exec/http-probe.js';

const ROOT = join(import.meta.dirname, '..', '..');

let resultsRoot;
let summary;

before(async () => {
  resultsRoot = mkdtempSync(join(tmpdir(), 'nr-bench-rotation-'));
  const port = await pickPort();
  const run = spawnSync(
    process.execPath,
    [
      join(ROOT, 'scripts/run.js'),
      '--results-dir', resultsRoot,
      '--port', String(port),
      '--no-validate',
      '--json',
      '--frameworks', 'raw-node,hono',
      '--scenario', 'hello-world',
      '--rotate',
      '--duration', '1',
      '--runs', '2',
      '--connections', '8',
      '--profile', 'quick',
      '--warmup', '1s',
      '--scenario-warmup', '1s',
      '--cooldown', '0',
      '--pause', '0',
    ],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000 }
  );
  assert.equal(run.status, 0, `run.js failed:\n${run.stderr}`);
  summary = JSON.parse(run.stdout);
});

after(() => {
  if (resultsRoot) rmSync(resultsRoot, { recursive: true, force: true });
});

test('a rotated two-framework run measures every framework once per pass and merges the passes', () => {
  assert.equal(summary.ok, true);
  for (const id of ['raw-node', 'hono']) {
    const cell = summary.results[id].scenarios['hello-world'].concurrencyResults['8'];
    assert.equal(cell.runs.length, 2, `${id}: one measured run per pass`);
    assert.ok(cell.runs.every((run) => run.rps > 0), `${id}: every run measured something`);
    assert.deepEqual(cell.warmup, { connections: 8, duration: '1s' });
    assert.ok(cell.runs.every((run) => typeof run.clientCpu?.busyPct === 'number'), `${id}: client CPU recorded`);
    assert.ok(summary.results[id].memory, `${id}: server memory sampled`);
  }
});
