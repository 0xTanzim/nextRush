import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CELL_STATUS,
  EVIDENCE_TIERS,
  PLACEMENT_STRENGTH,
  POLICY_ACTIONS,
  RUN_MODES,
  RUN_STATES,
  SCOPE_UNIT_REGEX,
  buildScopeUnitName,
} from '../../core/policy.js';
import {
  computeCgroupV2Delta,
  probeCgroupCapabilities,
  verifyPlacement,
  wrapWithSystemdUserScope,
} from '../../exec/cgroup-v2.js';
import { allocateDisjointPins } from '../../exec/system.js';
import { METRIC_STATUS, createMetricEnvelope } from '../../core/metric-status.js';

test('policy enums and buildScopeUnitName match SCOPE_UNIT_REGEX for all four roles', () => {
  assert.deepEqual(Object.values(RUN_MODES), ['developer', 'controlled']);
  assert.ok(Object.values(EVIDENCE_TIERS).includes('PUBLISHABLE'));
  assert.ok(Object.values(CELL_STATUS).includes('INVALID_CONTAMINATED'));
  assert.ok(Object.values(PLACEMENT_STRENGTH).includes('cgroup_contained'));
  assert.ok(Object.values(POLICY_ACTIONS).includes('YIELD_AFTER_CELL'));
  assert.ok(Object.values(RUN_STATES).includes('CELL_RUNNING'));

  for (const role of ['server', 'driver', 'observer', 'watchdog']) {
    const unit = buildScopeUnitName('2026-12-21T06-00-00', role, role === 'watchdog' ? 4242 : 1);
    assert.match(unit, SCOPE_UNIT_REGEX, `${role} unit ${unit} must match SCOPE_UNIT_REGEX`);
  }
});

test('probeCgroupCapabilities detects delegated controllers without claiming cpuset', () => {
  const caps = probeCgroupCapabilities({
    hasSystemdRun: true,
    readFile: (path) => {
      if (path.endsWith('/cgroup.controllers')) return 'cpu io memory pids\n';
      if (path.endsWith('/cpu.max')) return 'max 100000\n';
      throw new Error('ENOENT');
    },
    exists: (path) => path === '/sys/fs/cgroup' || path.endsWith('/cgroup.controllers') || path.endsWith('/cpu.max'),
    userSlicePath: '/sys/fs/cgroup/user.slice/user-1000.slice',
  });
  assert.equal(caps.cgroupV2Mounted, true);
  assert.equal(caps.systemdRunAvailable, true);
  assert.deepEqual(caps.delegatedControllers, ['cpu', 'io', 'memory', 'pids']);
  assert.equal(caps.cpusetDelegated, false);
  assert.equal(caps.memoryAccountingAvailable, true);
  assert.equal(caps.cpuWeightAvailable, true);
  assert.equal(caps.ioWeightAvailable, true);
});

test('wrapWithSystemdUserScope omits CPUAccounting=yes and applies weights only when requested', () => {
  const controlled = wrapWithSystemdUserScope('node', ['server.js'], {
    scopeUnit: 'nextrush-bench-r1-server-1.scope',
    hasSystemdRun: true,
  });
  assert.equal(controlled.wrapped, true);
  assert.ok(!controlled.args.includes('CPUAccounting=yes'));
  assert.ok(controlled.args.includes('MemoryAccounting=yes'));
  assert.ok(!controlled.args.some((a) => a.startsWith('CPUWeight=')));
  assert.ok(!controlled.args.some((a) => a.startsWith('CPUQuota=')));

  const dev = wrapWithSystemdUserScope('node', ['server.js'], {
    scopeUnit: 'nextrush-bench-r1-server-1.scope',
    hasSystemdRun: true,
    cpuWeight: 20,
    ioWeight: 20,
  });
  assert.ok(dev.args.includes('CPUWeight=20'));
  assert.ok(dev.args.includes('IOWeight=20'));
  assert.ok(!dev.args.some((a) => a.startsWith('CPUQuota=')));
});

test('verifyPlacement caps at cgroup_contained when cpuset is not delegated and never fakes isolated_verified', () => {
  const caps = {
    cpusetDelegated: false,
    delegatedControllers: ['cpu', 'io', 'memory', 'pids'],
  };
  const contained = verifyPlacement({
    server: {
      pid: 100,
      expectedPin: '6,7',
      effectiveCpusAllowed: '6-7',
      scopeUnit: 'nextrush-bench-r1-server-1.scope',
      cgroupDir: '/sys/fs/cgroup/user.slice/user-1000.slice/nextrush-bench-r1-server-1.scope',
      cgroupProcsVerified: true,
    },
    driver: {
      pid: 101,
      expectedPin: '2,4',
      effectiveCpusAllowed: '2,4',
      scopeUnit: 'nextrush-bench-r1-driver-1.scope',
      cgroupDir: '/sys/fs/cgroup/user.slice/user-1000.slice/nextrush-bench-r1-driver-1.scope',
      cgroupProcsVerified: true,
    },
    capabilities: caps,
  });
  assert.equal(contained.placementStrength, PLACEMENT_STRENGTH.CGROUP_CONTAINED);
  assert.equal(contained.applied.affinity, 'verified');
  assert.equal(contained.applied.containment, 'cgroup_verified');
  assert.equal(contained.applied.isolation, 'not_enforced');

  const affinityOnly = verifyPlacement({
    server: {
      pid: 100,
      expectedPin: '6,7',
      effectiveCpusAllowed: '6-7',
      scopeUnit: null,
      cgroupDir: null,
      cgroupProcsVerified: false,
    },
    capabilities: caps,
  });
  assert.equal(affinityOnly.placementStrength, PLACEMENT_STRENGTH.AFFINITY_ONLY);

  const mismatched = verifyPlacement({
    server: {
      pid: 100,
      expectedPin: '6,7',
      effectiveCpusAllowed: '0-7',
      scopeUnit: null,
      cgroupDir: null,
      cgroupProcsVerified: false,
    },
    capabilities: caps,
  });
  assert.equal(mismatched.placementStrength, PLACEMENT_STRENGTH.UNVERIFIED);
});

test('computeCgroupV2Delta rejects negative counter deltas instead of emitting negative values', () => {
  const before = {
    available: true,
    cpuStat: createMetricEnvelope({ name: 'cpu.stat', status: METRIC_STATUS.MEASURED, value: { usage_usec: 5000 } }),
  };
  const after = {
    available: true,
    cpuStat: createMetricEnvelope({ name: 'cpu.stat', status: METRIC_STATUS.MEASURED, value: { usage_usec: 4000 } }),
  };
  const delta = computeCgroupV2Delta(before, after);
  assert.equal(delta.cpuStatDelta.status, METRIC_STATUS.INVALID);
  assert.equal(delta.cpuStatDelta.value, null);
  assert.match(delta.cpuStatDelta.error, /negative/i);
});

test('allocateDisjointPins explicitly labels allocation as planned_not_enforced', () => {
  const plan = allocateDisjointPins({ groups: [[0, 1], [2, 3], [4, 5], [6, 7]], logicalCpus: 8 });
  assert.equal(plan.allocationKind, 'planned_not_enforced');
});
