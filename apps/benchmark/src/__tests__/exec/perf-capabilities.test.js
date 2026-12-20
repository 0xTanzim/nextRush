import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseSysctlInt, probePerfCapabilities } from '../../exec/perf-capabilities.js';

test('parseSysctlInt handles valid integers and rejects garbage', () => {
  assert.equal(parseSysctlInt('2\n'), 2);
  assert.equal(parseSysctlInt('-1'), -1);
  assert.equal(parseSysctlInt('0'), 0);
  assert.equal(parseSysctlInt(''), null);
  assert.equal(parseSysctlInt('n/a'), null);
});

test('probePerfCapabilities tests perf stat and perf record independently via live dry-run', () => {
  const calls = [];
  const cap = probePerfCapabilities({
    platform: 'linux',
    binaryExists: (name) => name === 'perf',
    readFile: (path) => {
      if (path.endsWith('perf_event_paranoid')) return '2\n';
      if (path.endsWith('unprivileged_bpf_disabled')) return '2\n';
      throw new Error('ENOENT');
    },
    run: (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'stat') {
        return { status: 0, stdout: '', stderr: '100,,cycles:u,1000,100.00,,\n' };
      }
      if (args[0] === 'record') {
        return {
          status: 255,
          stdout: '',
          stderr: "Error:\nAccess to performance monitoring and observability operations is limited.\nFailure to open event 'cycles:u'.\n",
        };
      }
      throw new Error(`unexpected call: ${cmd} ${args.join(' ')}`);
    },
  });

  assert.equal(calls.length, 2);
  assert.ok(!calls.some((c) => c.includes('--version')), 'must never infer capability from --version');
  assert.equal(cap.perfEventParanoid, 2);
  assert.equal(cap.unprivilegedBpfDisabled, 2);
  assert.equal(cap.perfStat.available, true);
  assert.equal(cap.perfStat.status, 'measured');
  assert.equal(cap.perfStat.permissionMechanism, 'cap_perfmon_or_user_only');
  assert.equal(cap.perfRecord.available, false);
  assert.equal(cap.perfRecord.status, 'unavailable');
  assert.equal(cap.perfRecord.permissionMechanism, 'blocked');
  assert.match(cap.perfRecord.reason, /paranoid|limited|Failure to open/i);
});

test('probePerfCapabilities returns unsupported on non-linux and unavailable when binary missing', () => {
  const nonLinux = probePerfCapabilities({ platform: 'darwin' });
  assert.equal(nonLinux.perfStat.status, 'unsupported');
  assert.equal(nonLinux.perfRecord.status, 'unsupported');

  const noBinary = probePerfCapabilities({ platform: 'linux', binaryExists: () => false });
  assert.equal(noBinary.perfStat.status, 'unavailable');
  assert.equal(noBinary.perfRecord.status, 'unavailable');
});
