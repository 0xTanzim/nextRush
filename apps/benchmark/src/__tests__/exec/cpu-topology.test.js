import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allocateDisjointPins, expandCpuList, pinsSharePhysicalCore } from '../../exec/system.js';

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

const SMT_4C = [[0, 4], [1, 5], [2, 6], [3, 7]];

test('4C/8T: the OS keeps the first physical core, the server owns a whole core, the client gets whole other cores', () => {
  const pins = allocateDisjointPins({ groups: SMT_4C });
  assert.equal(pins.serverPin, '3,7');
  assert.equal(pins.clientPin, '1,2');
  assert.equal(pins.reservedPin, '0,4');
  assert.equal(pins.physicalCores, 4);
  assert.equal(pins.logicalCpus, 8);
});

test('no pin handed out overlaps another, and none lands on the OS-reserved core', () => {
  const pins = allocateDisjointPins({ groups: SMT_4C });
  const server = new Set(expandCpuList(pins.serverPin));
  const client = new Set(expandCpuList(pins.clientPin));
  const reserved = new Set(expandCpuList(pins.reservedPin));
  for (const cpu of server) assert.ok(!client.has(cpu) && !reserved.has(cpu));
  for (const cpu of client) assert.ok(!reserved.has(cpu));
});

test('8C/16T scales: the server still owns one whole core and the client gets every middle core', () => {
  const groups = Array.from({ length: 8 }, (_, i) => [i, i + 8]);
  const pins = allocateDisjointPins({ groups });
  assert.equal(pins.serverPin, '7,15');
  assert.equal(pins.clientPin, '1,2,3,4,5,6');
  assert.equal(pins.reservedPin, '0,8');
});

test('4 cores without SMT: one core for the OS, one for the server, the rest for the client', () => {
  const pins = allocateDisjointPins({ groups: [[0], [1], [2], [3]] });
  assert.equal(pins.serverPin, '3');
  assert.equal(pins.clientPin, '1,2');
  assert.equal(pins.reservedPin, '0');
});

test('2C/4T has no spare core for the OS, so it is not reserved', () => {
  const pins = allocateDisjointPins({ groups: [[0, 2], [1, 3]] });
  assert.equal(pins.serverPin, '1,3');
  assert.equal(pins.clientPin, '0');
  assert.equal(pins.reservedPin, null);
});

test('a single physical core cannot be split, so it falls back to logical CPUs when SMT exists', () => {
  const pins = allocateDisjointPins({ groups: [[0, 1]], logicalCpus: 2 });
  assert.equal(pins.serverPin, '0');
  assert.equal(pins.clientPin, '1');
});

test('the synthetic 4C/8T allocation never shares a physical core between server and client', () => {
  const pins = allocateDisjointPins({ groups: SMT_4C });
  assert.equal(pinsSharePhysicalCore(pins.serverPin, pins.clientPin, { groups: SMT_4C }), false);
  assert.equal(pinsSharePhysicalCore('0', '4', { groups: SMT_4C }), true);
});
