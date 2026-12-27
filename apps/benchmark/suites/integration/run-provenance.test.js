import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pickPort } from '../../src/exec/http-probe.js';

const ROOT = join(import.meta.dirname, '..', '..');
const REAL_RESULTS = join(ROOT, 'results');

function snapshotRealResults() {
  if (!existsSync(REAL_RESULTS)) return null;
  return readdirSync(REAL_RESULTS)
    .sort()
    .map((name) => `${name}:${statSync(join(REAL_RESULTS, name)).mtimeMs}`);
}

let resultsRoot;
let realResultsBefore;
let outcome;

before(async () => {
  resultsRoot = mkdtempSync(join(tmpdir(), 'nr-bench-integration-'));
  realResultsBefore = snapshotRealResults();
  const port = await pickPort();

  const args = [
    join(ROOT, 'scripts/run.js'),
    '--results-dir', resultsRoot,
    '--port', String(port),
    '--no-validate',
    '--json',
    '--framework', 'raw-node',
    '--scenario', 'hello-world',
    '--duration', '2',
    '--runs', '1',
    '--connections', '64',
    '--profile', 'quick',
    '--warmup', '1s',
    '--scenario-warmup', '1s',
    '--cooldown', '0',
    '--pause', '0',
  ];
  const run = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 90_000 });
  assert.equal(run.status, 0, `run.js failed:\n${run.stdout}\n${run.stderr}`);

  const summary = JSON.parse(run.stdout);
  assert.equal(summary.ok, true);
  const runId = summary.runId;
  assert.ok(runId, `no runId in the JSON summary:\n${run.stdout}`);
  assert.match(run.stderr, /Run ID:/);
  outcome = { runId, report: JSON.parse(readFileSync(join(resultsRoot, runId, 'results.json'), 'utf8')) };
});

after(() => {
  if (resultsRoot) rmSync(resultsRoot, { recursive: true, force: true });
});

test('G10: the run wrote into --results-dir and left the real results/ directory untouched', () => {
  assert.ok(existsSync(join(resultsRoot, 'latest', 'results.json')), '--results-dir must also receive the latest copy');
  assert.deepEqual(snapshotRealResults(), realResultsBefore);
});

test('warmup/cooldown/pause values in the recorded configuration match the CLI overrides', () => {
  const { configuration } = outcome.report;
  assert.equal(configuration.warmupDuration, '1s');
  assert.equal(configuration.scenarioWarmupDuration, '1s');
  assert.equal(configuration.cooldownMs, 0);
  assert.equal(configuration.pauseBetweenTestsMs, 0);
});

test('G1: the environment is snapshotted before the first server starts and again after the last one stops', () => {
  const { configuration } = outcome.report;
  assert.ok(configuration.environmentStart, 'environmentStart missing');
  assert.ok(configuration.environmentEnd, 'environmentEnd missing');

  const startedAt = Date.parse(configuration.environmentStart.capturedAt);
  const endedAt = Date.parse(configuration.environmentEnd.capturedAt);
  const measuredSeconds = 1 + 1 + 2;
  assert.ok(
    endedAt - startedAt >= measuredSeconds * 1000,
    `end snapshot must come after the whole measurement (${endedAt - startedAt}ms apart, expected >= ${measuredSeconds * 1000}ms)`
  );
  assert.equal(configuration.hostLoadAvgAtStart, configuration.environmentStart.hostLoadAvg);
});

test('G3: a quick-profile run records its profile and is stamped non-publishable', () => {
  const { configuration, publishable, publishableReason } = outcome.report;
  assert.equal(configuration.profile, 'quick');
  assert.equal(configuration.profilePublishable, false);
  assert.equal(publishable, false);
  assert.match(publishableReason, /"quick" profile/);
});

test('G4: tool, parity outcome and build freshness are recorded as evidence', () => {
  const { configuration } = outcome.report;
  assert.equal(typeof configuration.tool, 'string');
  assert.equal(configuration.tool, outcome.report.tool);
  assert.equal(configuration.parity.validated, false);
  assert.equal(configuration.parity.passed, false);
  assert.equal(typeof configuration.buildFreshness.checked, 'boolean');
  assert.equal(typeof configuration.buildFreshness.staleCount, 'number');
  assert.equal(configuration.diagnosticSaturation, false);
});

test('FA9: each measured cell records the concurrency its warmup ran at', () => {
  const cell = outcome.report.results['raw-node'].scenarios['hello-world'].concurrencyResults['64'];
  assert.deepEqual(cell.warmup, { connections: 64, duration: '1s' });
});
