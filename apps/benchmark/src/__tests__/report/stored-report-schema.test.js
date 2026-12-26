import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STORED_REPORT_SCHEMA, SUPPORTED_STORED_REPORT_SCHEMAS, validateStoredReport } from '../../report/report-validation.js';

const valid = { schemaVersion: STORED_REPORT_SCHEMA, runId: 'r', configuration: {}, results: {} };

test('the schema id follows the same name/vN convention as the plan, doctor, compare and cloud documents', () => {
  assert.equal(STORED_REPORT_SCHEMA, 'nextrush-benchmark-results/v2');
  assert.ok(SUPPORTED_STORED_REPORT_SCHEMAS.includes(STORED_REPORT_SCHEMA));
});

test('a report missing schemaVersion is rejected instead of falling back to legacy shape', () => {
  const problems = validateStoredReport({ runId: 'r', configuration: {}, results: {} });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].field, 'schemaVersion');
});

test('a report that states the current schema is accepted', () => {
  assert.deepEqual(validateStoredReport({ ...valid, schemaVersion: STORED_REPORT_SCHEMA }), []);
});

test('a report from a legacy v1 or foreign schema is refused with the schema it states and the ones this build reads', () => {
  const v1Problems = validateStoredReport({ ...valid, schemaVersion: 'nextrush-benchmark-results/v1' });
  assert.equal(v1Problems.length, 1);
  assert.equal(v1Problems[0].field, 'schemaVersion');
  assert.match(v1Problems[0].message, /E_INCOMPARABLE_SCHEMA_V1/);
  assert.match(v1Problems[0].fix, /nextrush-benchmark-results\/v2/);

  const problems = validateStoredReport({ ...valid, schemaVersion: 'nextrush-benchmark-results/v9' });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].field, 'schemaVersion');
  assert.match(problems[0].message, /nextrush-benchmark-results\/v9/);
  assert.match(problems[0].fix, /nextrush-benchmark-results\/v2/);
});

test('a schemaVersion that is not a string is refused instead of being treated as absent', () => {
  assert.deepEqual(validateStoredReport({ ...valid, schemaVersion: 1 }).map((p) => p.field), ['schemaVersion']);
});
