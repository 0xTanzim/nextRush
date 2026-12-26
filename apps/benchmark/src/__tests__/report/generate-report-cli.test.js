import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { STORED_REPORT_SCHEMA, validateStoredReport } from '../../report/report-validation.js';
import { EXIT } from '../../core/exit-codes.js';
import { ROOT_DIR } from '../../core/paths.js';

const out = mkdtempSync(join(tmpdir(), 'nextrush-genreport-'));
after(() => rmSync(out, { recursive: true, force: true }));

const run = (...args) =>
  spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/generate-report.js'), ...args], { encoding: 'utf8' });

test('generate-report rejects an unknown flag with a usage error instead of ignoring it', () => {
  const result = run('--stdoutt');
  assert.equal(result.status, EXIT.USAGE);
  assert.match(result.stderr, /unknown flag --stdoutt/);
});

test('generate-report --help prints usage and exits 0', () => {
  const result = run('--help');
  assert.equal(result.status, EXIT.PASS);
  assert.match(result.stdout, /Usage: node scripts\/generate-report.js/);
});

test('a stored report without schemaVersion, results, runId or configuration is rejected with each missing field named', () => {
  assert.deepEqual(validateStoredReport({ schemaVersion: STORED_REPORT_SCHEMA, runId: 'r', configuration: {}, results: {} }), []);
  const problems = validateStoredReport({});
  assert.deepEqual(problems.map((p) => p.field), ['schemaVersion', 'runId', 'configuration', 'results']);
  assert.ok(problems.every((p) => p.fix));
});

test('a stored report whose results hold no frameworks, or a framework without scenarios, is rejected', () => {
  assert.deepEqual(
    validateStoredReport({ schemaVersion: STORED_REPORT_SCHEMA, runId: 'r', configuration: {}, results: { a: { framework: 'A' } } }).map((p) => p.field),
    ['results.a.scenarios']
  );
  assert.deepEqual(
    validateStoredReport({ schemaVersion: STORED_REPORT_SCHEMA, runId: 'r', configuration: {}, results: { a: { error: 'boom' } } }),
    [],
    'a framework that recorded an error is a valid report entry'
  );
  assert.deepEqual(validateStoredReport(null).map((p) => p.field), ['report']);
  assert.deepEqual(validateStoredReport([]).map((p) => p.field), ['report']);
});

test('generate-report exits 1 and names the problem for a results.json that is not a report', () => {
  const dir = join(out, 'broken');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ hello: 'world' }));

  const result = spawnSync(
    process.execPath,
    [join(ROOT_DIR, 'scripts/generate-report.js'), '--id', 'broken', '--out', join(out, 'artifacts'), '--results-dir', out],
    { encoding: 'utf8'}
  );
  assert.equal(result.status, EXIT.FAILURE);
  assert.match(result.stderr + result.stdout, /runId/);
});
