import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DOCTOR_SCHEMA, diagnose } from '../../doctor/doctor.js';
import { EXIT } from '../../core/exit-codes.js';

function healthy(overrides = {}) {
  return {
    platform: 'linux',
    nodeVersion: 'v26.12.1',
    installed: new Set([
      'wrk',
      'oha',
      'wrk2',
      'taskset',
      'perf',
      'hyperfine',
      'strace',
      'pidstat',
      'samply',
      'inferno-collapse-perf',
      'lstopo-no-graphics',
      'bpftool',
      'hotspot',
      'trace-cmd',
      'vegeta',
      'h2load',
      'bombardier',
      'bun',
      'deno',
    ]),
    versions: { wrk: 'wrk 4.2.0', oha: 'oha 1.17.0', wrk2: 'wrk2 (4.0.0)', bun: '1.4.5', deno: '2.9.8' },
    hostLoadAvg: 0.2,
    governors: ['performance'],
    turboDisabled: true,
    buildFreshness: { checked: true, packageCount: 12, staleCount: 0, stale: [] },
    pinning: { pinCores: '3,7', clientPinCores: '1,2', sharesPhysicalCore: false },
    physicalCores: 4,
    ...overrides,
  };
}

const byId = (report, id) => report.checks.find((check) => check.id === id);

test('a tuned, quiet host is ready to publish and every required check passes', () => {
  const report = diagnose(healthy());

  assert.equal(report.schema, DOCTOR_SCHEMA);
  assert.equal(report.ok, true);
  assert.equal(report.publishReady, true);
  assert.equal(report.exitCode, EXIT.PASS);
  assert.deepEqual(report.blockers, []);
  assert.ok(report.checks.every((check) => check.status === 'pass'), JSON.stringify(report.checks));
});

test('every check carries an id, a status and a message, and a fix whenever it is not passing', () => {
  const report = diagnose(
    healthy({ installed: new Set(), hostLoadAvg: 3, governors: ['powersave'], turboDisabled: false })
  );

  for (const check of report.checks) {
    assert.ok(check.id && check.message, JSON.stringify(check));
    assert.ok(['pass', 'warn', 'fail', 'skip'].includes(check.status), check.status);
    if (check.status === 'warn' || check.status === 'fail') {
      assert.ok(check.fix, `${check.id} must say how to fix it`);
    }
  }
});

test('a missing wrk blocks publishing but not exploratory runs', () => {
  const report = diagnose(healthy({ installed: new Set(['taskset']) }));

  assert.equal(byId(report, 'tool.wrk').status, 'warn');
  assert.equal(byId(report, 'tool.wrk').blocksPublish, true);
  assert.equal(report.ok, true);
  assert.equal(report.publishReady, false);
  assert.ok(report.blockers.some((b) => b.id === 'tool.wrk'));
});

test('optional tools that are absent are skipped, never blocking', () => {
  const report = diagnose(
    healthy({ installed: new Set(['wrk', 'taskset']), versions: { wrk: 'wrk 4.2.0' } })
  );

  for (const id of ['tool.oha', 'tool.wrk2', 'tool.perf', 'runtime.bun', 'runtime.deno']) {
    assert.equal(byId(report, id).status, 'skip', id);
    assert.equal(byId(report, id).blocksPublish, false, id);
  }
  assert.equal(report.publishReady, true);
});

test('a busy host blocks publishing and names the load and the ceiling', () => {
  const report = diagnose(healthy({ hostLoadAvg: 2.4 }));
  const load = byId(report, 'host.load');

  assert.equal(load.status, 'warn');
  assert.equal(load.blocksPublish, true);
  assert.match(load.message, /2\.4/);
  assert.match(load.message, /1/);
  assert.equal(report.publishReady, false);
});

test('an unreadable load average cannot show a quiet host', () => {
  const report = diagnose(healthy({ hostLoadAvg: null }));

  assert.equal(byId(report, 'host.load').status, 'warn');
  assert.equal(byId(report, 'host.load').blocksPublish, true);
});

test('powersave and active turbo are reported with a command the user runs, never one doctor runs', () => {
  const report = diagnose(healthy({ governors: ['powersave'], turboDisabled: false }));

  assert.equal(byId(report, 'host.governor').status, 'warn');
  assert.match(byId(report, 'host.governor').fix, /cpupower frequency-set -g performance/);
  assert.equal(byId(report, 'host.turbo').status, 'warn');
  assert.equal(byId(report, 'host.governor').blocksPublish, false);
  assert.equal(report.ok, true);
});

test('a stale build blocks publishing and lists the stale packages', () => {
  const report = diagnose(
    healthy({ buildFreshness: { checked: true, packageCount: 12, staleCount: 2, stale: ['@nextrush/core', '@nextrush/router'] } })
  );
  const build = byId(report, 'build.freshness');

  assert.equal(build.status, 'warn');
  assert.equal(build.blocksPublish, true);
  assert.match(build.message, /@nextrush\/core, @nextrush\/router/);
  assert.match(build.fix, /pnpm build/);
});

test('missing build outputs make the environment unusable and set the environment exit code', () => {
  const report = diagnose(
    healthy({ buildFreshness: { checked: false, packageCount: 0, staleCount: 0, stale: [], error: 'Built output missing' } })
  );

  assert.equal(byId(report, 'build.freshness').status, 'fail');
  assert.equal(report.ok, false);
  assert.equal(report.exitCode, EXIT.ENVIRONMENT);
});

test('server and client pins that share a physical core block publishing', () => {
  const report = diagnose(
    healthy({ pinning: { pinCores: '3,7', clientPinCores: '2,3', sharesPhysicalCore: true } })
  );

  assert.equal(byId(report, 'pinning.plan').status, 'warn');
  assert.equal(byId(report, 'pinning.plan').blocksPublish, true);
});

test('no pinning plan (no taskset) blocks publishing and says to install it', () => {
  const report = diagnose(
    healthy({
      installed: new Set(['wrk']),
      pinning: { pinCores: null, clientPinCores: null, sharesPhysicalCore: false },
    })
  );

  assert.equal(byId(report, 'tool.taskset').status, 'warn');
  assert.equal(byId(report, 'pinning.plan').status, 'warn');
  assert.equal(report.publishReady, false);
});

test('the pinning plan reports where server, client and the OS run', () => {
  const report = diagnose(healthy({ pinning: { pinCores: '3,7', clientPinCores: '1,2', sharesPhysicalCore: false } }));

  assert.match(byId(report, 'pinning.plan').message, /server 3,7/);
  assert.match(byId(report, 'pinning.plan').message, /client 1,2/);
});

test('a non-Linux host cannot pin or read governors and says so', () => {
  const report = diagnose(
    healthy({
      platform: 'darwin',
      installed: new Set(['wrk']),
      governors: [],
      turboDisabled: null,
      pinning: { pinCores: null, clientPinCores: null, sharesPhysicalCore: false },
    })
  );

  assert.equal(byId(report, 'host.governor').status, 'skip');
  assert.equal(byId(report, 'tool.taskset').status, 'skip');
  assert.equal(byId(report, 'pinning.plan').blocksPublish, true);
});

test('the report is JSON-serialisable and deterministic for the same probes', () => {
  const first = JSON.stringify(diagnose(healthy({ hostLoadAvg: 2 })));
  assert.equal(first, JSON.stringify(diagnose(healthy({ hostLoadAvg: 2 }))));
  assert.equal(JSON.parse(first).schema, DOCTOR_SCHEMA);
});

test('the diagnosis module cannot execute anything: it does not import child_process', () => {
  const source = readFileSync(new URL('../../doctor/doctor.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /child_process|execSync|spawn/);
});

test('with publish required, a blocker sets the exit code: missing tool 4, anything else 3', () => {
  const quiet = diagnose(healthy(), { publish: true });
  assert.equal(quiet.exitCode, EXIT.PASS);

  const noWrk = diagnose(healthy({ installed: new Set(['taskset']) }), { publish: true });
  assert.equal(noWrk.exitCode, EXIT.MISSING_TOOL);

  const busy = diagnose(healthy({ hostLoadAvg: 3 }), { publish: true });
  assert.equal(busy.exitCode, EXIT.ENVIRONMENT);

  assert.equal(diagnose(healthy({ hostLoadAvg: 3 })).exitCode, EXIT.PASS);
});
