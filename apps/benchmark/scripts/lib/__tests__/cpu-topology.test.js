import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allocateDisjointPins, expandCpuList, pinsSharePhysicalCore } from '../system.js';

test('expandCpuList expands comma lists and ranges accurately', () => {
  assert.deepEqual(expandCpuList('0,2-4,6'), [0, 2, 3, 4, 6]);
  assert.deepEqual(expandCpuList('bad'), []);
});

test('allocateDisjointPins returns non-overlapping server and client pins on multi-core hosts', () => {
  const pins = allocateDisjointPins();
  if (pins.physicalCores >= 2) {
    assert.ok(pins.serverPin);
    assert.ok(pins.clientPin);
    assert.equal(pinsSharePhysicalCore(pins.serverPin, pins.clientPin), false);
  }
});
