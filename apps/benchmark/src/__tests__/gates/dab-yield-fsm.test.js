import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  CELL_STATUS,
  PLACEMENT_STRENGTH,
  RUN_MODES,
  RUN_STATES,
  assertRunTransition,
  classifyCellValidity,
} from '../../core/policy.js';
import { EXIT } from '../../core/exit-codes.js';
import { ROOT_DIR } from '../../core/paths.js';
import { pickPort } from '../../exec/http-probe.js';
import { derivePublishable } from '../../gates/publishable.js';
import { makePublishableConfig, resultsWithTimeouts } from './publishable-fixtures.js';

function withCleanClientCpu(results, busyPct = 20) {
  const clone = structuredClone(results);
  for (const fw of Object.values(clone)) {
    for (const sc of Object.values(fw.scenarios ?? {})) {
      for (const cell of Object.values(sc.concurrencyResults ?? {})) {
        for (const run of cell.runs ?? []) {
          run.clientCpu = { busyPct };
        }
      }
    }
  }
  return clone;
}

test('derivePublishable rejects developer mode runs even when all other criteria pass', () => {
  const config = makePublishableConfig({ mode: RUN_MODES.DEVELOPER });
  const results = withCleanClientCpu(resultsWithTimeouts(0));

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /developer/i);
});

test('derivePublishable rejects controlled runs with INVALID_CONTAMINATED run or cell evidence even when clientCpu is clean', () => {
  const config = makePublishableConfig({ mode: RUN_MODES.CONTROLLED });

  const runContaminated = withCleanClientCpu(resultsWithTimeouts(0), 18);
  runContaminated['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs[1].evidence = {
    validity: {
      status: CELL_STATUS.INVALID_CONTAMINATED,
      reasonCodes: ['REMOTE_SERVER_CONTAMINATED'],
    },
  };
  const runOutcome = derivePublishable(config, runContaminated);
  assert.equal(runOutcome.publishable, false);
  assert.match(runOutcome.reason, /INVALID_CONTAMINATED|REMOTE_SERVER_CONTAMINATED/);

  const cellContaminated = withCleanClientCpu(resultsWithTimeouts(0), 18);
  cellContaminated['raw-node'].scenarios['hello-world'].concurrencyResults[64].evidence = {
    validity: {
      status: CELL_STATUS.INVALID_CONTAMINATED,
      reasonCodes: ['REMOTE_AGENT_RESTARTED'],
    },
  };
  const cellOutcome = derivePublishable(config, cellContaminated);
  assert.equal(cellOutcome.publishable, false);
  assert.match(cellOutcome.reason, /INVALID_CONTAMINATED|REMOTE_AGENT_RESTARTED/);

  const suspendOnly = withCleanClientCpu(resultsWithTimeouts(0), 18);
  suspendOnly['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs[0].evidence = {
    validity: {
      status: CELL_STATUS.VALID,
      reasonCodes: ['SUSPEND_RESUME_CROSSED'],
    },
  };
  const suspendOutcome = derivePublishable(config, suspendOnly);
  assert.equal(suspendOutcome.publishable, false);
  assert.match(suspendOutcome.reason, /SUSPEND_RESUME_CROSSED/);

  const suspendFlag = withCleanClientCpu(resultsWithTimeouts(0), 18);
  suspendFlag['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs[0].evidence = {
    timing: { suspendCrossed: true },
  };
  const flagOutcome = derivePublishable(config, suspendFlag);
  assert.equal(flagOutcome.publishable, false);
  assert.match(flagOutcome.reason, /SUSPEND_RESUME_CROSSED/);
});

test('derivePublishable accepts controlled run with clean clientCpu and VALID cell evidence', () => {
  const config = makePublishableConfig({ mode: RUN_MODES.CONTROLLED });
  const results = withCleanClientCpu(resultsWithTimeouts(0), 22);
  results['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs.forEach((run) => {
    run.evidence = { validity: { status: CELL_STATUS.VALID, reasonCodes: [] } };
  });

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, true);
  assert.equal(outcome.reason, null);
});

test('classifyCellValidity prioritizes hard contamination over low telemetry coverage', () => {
  const lowCoverageOnly = classifyCellValidity(
    {
      coverage: { coveragePct: 40 },
      placementStrength: PLACEMENT_STRENGTH.CGROUP_CONTAINED,
      contaminationEvents: [],
    },
    { mode: RUN_MODES.CONTROLLED }
  );
  assert.equal(lowCoverageOnly.status, CELL_STATUS.INCOMPLETE);
  assert.deepEqual(lowCoverageOnly.reasonCodes, ['LOW_TELEMETRY_COVERAGE']);

  const combined = classifyCellValidity(
    {
      timing: { suspendCrossed: true },
      coverage: { coveragePct: 40 },
      placementStrength: PLACEMENT_STRENGTH.CGROUP_CONTAINED,
      contaminationEvents: [
        { severity: 'hard', reasonCode: 'REMOTE_SERVER_CONTAMINATED' },
      ],
    },
    { mode: RUN_MODES.CONTROLLED }
  );
  assert.equal(combined.status, CELL_STATUS.INVALID_CONTAMINATED);
  assert.ok(combined.reasonCodes.includes('SUSPEND_RESUME_CROSSED'));
  assert.ok(combined.reasonCodes.includes('REMOTE_SERVER_CONTAMINATED'));
  assert.ok(combined.reasonCodes.includes('LOW_TELEMETRY_COVERAGE'));

  const devClean = classifyCellValidity(
    { coverage: { coveragePct: 20 }, contaminationEvents: [] },
    { mode: RUN_MODES.DEVELOPER }
  );
  assert.equal(devClean.status, CELL_STATUS.DIAGNOSTIC_ONLY);
  assert.deepEqual(devClean.reasonCodes, []);
});

test('run.js rejects invalid --yield-timeout and --max-cell-retries with usage error JSON', () => {
  const runScript = join(ROOT_DIR, 'scripts', 'run.js');

  const badTimeout = spawnSync(
    process.execPath,
    [runScript, '--framework', 'raw-node', '--scenario', 'hello-world', '--yield-timeout', 'bogus', '--json'],
    { cwd: ROOT_DIR, encoding: 'utf8', timeout: 15_000 }
  );
  assert.equal(badTimeout.status, EXIT.USAGE);
  const badTimeoutJson = JSON.parse(badTimeout.stdout);
  assert.equal(badTimeoutJson.ok, false);
  assert.equal(badTimeoutJson.error?.code, 'E_INVALID_YIELD_TIMEOUT');

  const badRetries = spawnSync(
    process.execPath,
    [runScript, '--framework', 'raw-node', '--scenario', 'hello-world', '--max-cell-retries', '-1', '--json'],
    { cwd: ROOT_DIR, encoding: 'utf8', timeout: 15_000 }
  );
  assert.equal(badRetries.status, EXIT.USAGE);
  const badRetriesJson = JSON.parse(badRetries.stdout);
  assert.equal(badRetriesJson.ok, false);
  assert.equal(badRetriesJson.error?.code, 'E_INVALID_MAX_CELL_RETRIES');
});

function writeStubWrk(dir) {
  const wrkPath = join(dir, 'wrk');
  writeFileSync(
    wrkPath,
    [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then',
      '  echo "wrk 4.2.0 [epoll]"',
      '  exit 0',
      'fi',
      'cat <<EOF',
      'Running 1s test @ http://127.0.0.1/',
      '  1 threads and 16 connections',
      '  Thread Stats   Avg      Stdev     Max   +/- Stdev',
      '    Latency     1.00ms  0.20ms   2.00ms   90.00%',
      '    Req/Sec    10.00k   0.50k   11.00k   90.00%',
      '  Latency Distribution',
      '     50%    0.95ms',
      '     75%    1.10ms',
      '     90%    1.25ms',
      '     99%    1.80ms',
      '  10000 requests in 1.00s, 1.20MB read',
      'Requests/sec:  10000.00',
      'Transfer/sec:      1.20MB',
      'EOF',
      '',
    ].join('\n')
  );
  chmodSync(wrkPath, 0o755);
  return wrkPath;
}

test('run.js records valid stateTransitions and honors --yield-timeout and --max-cell-retries', async () => {
  const runScript = join(ROOT_DIR, 'scripts', 'run.js');
  const tmpDir = mkdtempSync(join(tmpdir(), 'dab-yield-fsm-'));
  const stubBinDir = mkdtempSync(join(tmpdir(), 'dab-yield-fsm-bin-'));
  const port = await pickPort();
  try {
    writeStubWrk(stubBinDir);
    const res = spawnSync(
      process.execPath,
      [
        runScript,
        '--tool', 'wrk',
        '--framework', 'raw-node',
        '--scenario', 'hello-world',
        '--duration', '1s',
        '--runs', '1',
        '--connections', '16',
        '--warmup', '0s',
        '--scenario-warmup', '0s',
        '--no-pin',
        '--cgroup', 'off',
        '--yield-timeout', '45s',
        '--max-cell-retries', '2',
        '--results-dir', tmpDir,
        '--port', String(port),
        '--json',
      ],
      {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        timeout: 60_000,
        env: { ...process.env, PATH: `${stubBinDir}:${process.env.PATH ?? ''}` },
      }
    );
    assert.equal(res.status, 0, `run.js failed (status=${res.status}): stderr=${res.stderr}\nstdout=${res.stdout}`);
    assert.ok(res.stdout.trim().length > 0, `run.js exited 0 with empty stdout! stderr=${res.stderr}`);

    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.mode, RUN_MODES.DEVELOPER);
    assert.equal(payload.publishable, false);
    assert.equal(payload.yieldTimeoutMs, 45_000);
    assert.equal(payload.maxCellRetries, 2);
    assert.ok(Array.isArray(payload.stateTransitions));
    assert.ok(payload.stateTransitions.length >= 5);

    const saved = JSON.parse(readFileSync(join(payload.resultsDir, 'results.json'), 'utf8'));
    assert.equal(saved.configuration.yieldTimeoutMs, 45_000);
    assert.equal(saved.configuration.maxCellRetries, 2);
    assert.deepEqual(
      saved.configuration.stateTransitions.map((t) => [t.from, t.to]),
      [
        [RUN_STATES.INIT, RUN_STATES.PREFLIGHT],
        [RUN_STATES.PREFLIGHT, RUN_STATES.LEASE_ACQUIRED],
        [RUN_STATES.LEASE_ACQUIRED, RUN_STATES.RESOURCE_PLAN_VERIFIED],
        [RUN_STATES.RESOURCE_PLAN_VERIFIED, RUN_STATES.FINALISING],
        [RUN_STATES.FINALISING, RUN_STATES.COMPLETED],
      ]
    );
    for (const transition of saved.configuration.stateTransitions) {
      assert.equal(assertRunTransition(transition.from, transition.to), transition.to);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(stubBinDir, { recursive: true, force: true });
  }
});
