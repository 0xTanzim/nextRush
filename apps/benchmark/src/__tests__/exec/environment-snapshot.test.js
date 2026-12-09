import assert from 'node:assert/strict';
import { test } from 'node:test';

import { captureEnvironmentSnapshot } from '../../exec/system.js';

test('captureEnvironmentSnapshot records when it ran and the host load at that moment', () => {
  const before = Date.now();
  const snapshot = captureEnvironmentSnapshot();
  const after = Date.now();

  const capturedAt = Date.parse(snapshot.capturedAt);
  assert.ok(Number.isFinite(capturedAt), 'capturedAt must be an ISO timestamp');
  assert.ok(capturedAt >= before && capturedAt <= after);
  assert.ok(snapshot.hostLoadAvg === null || (typeof snapshot.hostLoadAvg === 'number' && snapshot.hostLoadAvg >= 0));
  assert.ok(Array.isArray(snapshot.governors));
  assert.ok(snapshot.turboDisabled === null || typeof snapshot.turboDisabled === 'boolean');
});

test('captureEnvironmentSnapshot reads the load average at call time, not at import time', async () => {
  const os = await import('node:os');
  const original = os.default.loadavg;
  try {
    os.default.loadavg = () => [7.25, 0, 0];
    assert.equal(captureEnvironmentSnapshot().hostLoadAvg, 7.25);
    os.default.loadavg = () => [0.5, 0, 0];
    assert.equal(captureEnvironmentSnapshot().hostLoadAvg, 0.5);
  } finally {
    os.default.loadavg = original;
  }
});
