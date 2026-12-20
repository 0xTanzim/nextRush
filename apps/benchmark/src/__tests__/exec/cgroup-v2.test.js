import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseKeyValueLines,
  parseProcCgroupV2Path,
  readCgroupV2Metrics,
  wrapWithSystemdUserScope,
} from '../../exec/cgroup-v2.js';

test('parseProcCgroupV2Path extracts unified cgroup v2 path from /proc/<pid>/cgroup', () => {
  const sample = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/nextrush-bench.scope\n';
  assert.equal(
    parseProcCgroupV2Path(sample),
    '/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/nextrush-bench.scope'
  );
  assert.equal(parseProcCgroupV2Path('1:name=systemd:/legacy\n'), null);
  assert.equal(parseProcCgroupV2Path(''), null);
});

test('parseKeyValueLines parses memory.events and cpu.stat', () => {
  const parsed = parseKeyValueLines('usage_usec 125000\nuser_usec 100000\nsystem_usec 25000\nnr_throttled 3\n');
  assert.deepEqual(parsed, {
    usage_usec: 125000,
    user_usec: 100000,
    system_usec: 25000,
    nr_throttled: 3,
  });
});

test('readCgroupV2Metrics capability-probes each file independently and marks missing files unavailable', () => {
  const files = {
    '/sys/fs/cgroup/demo/memory.current': '52428800\n',
    '/sys/fs/cgroup/demo/memory.peak': '67108864\n',
    '/sys/fs/cgroup/demo/memory.events': 'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\n',
    '/sys/fs/cgroup/demo/memory.pressure': 'some avg10=0.00 avg60=0.00 avg300=0.00 total=120\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n',
    '/sys/fs/cgroup/demo/cpu.stat': 'usage_usec 400000\nuser_usec 350000\nsystem_usec 50000\nnr_periods 10\nnr_throttled 0\nthrottled_usec 0\n',
    '/sys/fs/cgroup/demo/cpu.max': 'max 100000\n',
    '/sys/fs/cgroup/demo/cpu.pressure': 'some avg10=0.50 avg60=0.10 avg300=0.05 total=5000\n',
  };

  const snap = readCgroupV2Metrics('/sys/fs/cgroup/demo', {
    readFile: (path) => {
      if (!(path in files)) throw new Error('ENOENT');
      return files[path];
    },
  });

  assert.equal(snap.available, true);
  assert.equal(snap.memoryCurrent.status, 'measured');
  assert.equal(snap.memoryCurrent.value, 52428800);
  assert.equal(snap.memoryPeak.status, 'measured');
  assert.equal(snap.memoryPeak.value, 67108864);
  assert.equal(snap.memoryEvents.status, 'measured');
  assert.equal(snap.memoryEvents.value.oom_kill, 0);
  assert.equal(snap.cpuStat.status, 'measured');
  assert.equal(snap.cpuStat.value.usage_usec, 400000);
  assert.equal(snap.cpuMax.status, 'measured');
  assert.equal(snap.cpusetEffective.status, 'unavailable');
  assert.equal(snap.cpusetEffective.value, null);
});

test('wrapWithSystemdUserScope wraps command with MemoryAccounting and CPUAccounting when available', () => {
  const wrapped = wrapWithSystemdUserScope('node', ['server.js'], {
    scopeUnit: 'nr-test-scope',
    hasSystemdRun: true,
  });
  assert.equal(wrapped.wrapped, true);
  assert.equal(wrapped.command, 'systemd-run');
  assert.ok(wrapped.args.includes('--user'));
  assert.ok(wrapped.args.includes('--scope'));
  assert.ok(wrapped.args.includes('MemoryAccounting=yes'));
  assert.ok(!wrapped.args.includes('CPUAccounting=yes'));
  assert.equal(wrapped.args[wrapped.args.length - 2], 'node');
  assert.equal(wrapped.args[wrapped.args.length - 1], 'server.js');

  const fallback = wrapWithSystemdUserScope('node', ['server.js'], { hasSystemdRun: false });
  assert.equal(fallback.wrapped, false);
  assert.equal(fallback.command, 'node');
  assert.deepEqual(fallback.args, ['server.js']);
});
