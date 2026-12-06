import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

import { DOCTOR_SCHEMA } from '../../doctor/doctor.js';
import { EXIT } from '../../core/exit-codes.js';
import { ROOT_DIR } from '../../core/paths.js';

const run = (...args) =>
  spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/doctor.js'), ...args], { encoding: 'utf8' });

test('doctor --json writes exactly one JSON document to stdout and exits with its own exitCode', () => {
  const result = run('--json');
  const report = JSON.parse(result.stdout);

  assert.equal(report.schema, DOCTOR_SCHEMA);
  assert.equal(result.status, report.exitCode);
  assert.ok(Array.isArray(report.checks) && report.checks.length > 0);
  assert.equal(result.stdout.trim().split('\n').length, 1);
});

test('doctor --publish exits 0 only when the report says the host is publish-ready', () => {
  const result = run('--json', '--publish');
  const report = JSON.parse(result.stdout);

  assert.equal(result.status === EXIT.PASS, report.publishReady);
});

test('doctor rejects an unknown flag with a usage error in the shared error shape', () => {
  const result = run('--json', '--nope');
  const body = JSON.parse(result.stdout);

  assert.equal(result.status, EXIT.USAGE);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'E_UNKNOWN_FLAG');
  assert.ok(body.error.fix);
});

test('doctor --help prints usage and changes nothing', () => {
  const result = run('--help');

  assert.equal(result.status, EXIT.PASS);
  assert.match(result.stdout, /never runs sudo/);
});
