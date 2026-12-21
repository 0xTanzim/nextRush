import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { assertValidSteadyDuration, MIN_STEADY_DURATION_SEC } from '../../../scripts/xray.mjs';

test('assertValidSteadyDuration rejects <30s with actionable AX-first error unless --smoke is set', () => {
  assert.equal(MIN_STEADY_DURATION_SEC, 30);

  for (const bad of ['5s', '10s', '29s']) {
    assert.throws(
      () => assertValidSteadyDuration(bad, false),
      (err) => {
        assert.equal(err.code, 'E_DURATION_TOO_SHORT');
        assert.match(err.message, /30s/);
        assert.match(err.fix, /--duration 30s/);
        assert.match(err.fix, /--smoke/);
        return true;
      }
    );
  }

  assert.equal(assertValidSteadyDuration('30s', false), 30);
  assert.equal(assertValidSteadyDuration('60s', false), 60);
  assert.equal(assertValidSteadyDuration('10s', true), 10);
});

test('xray.mjs CLI exits non-zero on --duration 10s with actionable message', () => {
  const script = resolve(process.cwd(), 'scripts/xray.mjs');
  const res = spawnSync(process.execPath, [script, '--duration', '10s'], { encoding: 'utf8', timeout: 5000 });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /30s/);
  assert.match(res.stderr, /--duration 30s/);
  assert.match(res.stderr, /--smoke/);
});
