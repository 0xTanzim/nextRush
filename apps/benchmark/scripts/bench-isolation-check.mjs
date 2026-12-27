#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

import {
  readAncestorCpuMax,
  readCgroupV2Metrics,
  resolveProcessCgroupV2Dir,
  verifyCgroupMembership,
  wrapWithSystemdUserScope,
} from '../src/exec/cgroup-v2.js';

const wantJson = process.argv.includes('--json');
const parentCgroupDir = resolveProcessCgroupV2Dir(process.pid);
const wrapped = wrapWithSystemdUserScope(process.execPath, [
  '-e',
  "import('node:fs').then(fs => console.log(fs.readFileSync('/proc/self/cgroup','utf8').trim()))",
]);

let serverCgroupDir = null;
let probeError = null;
if (wrapped.wrapped) {
  const res = spawnSync(wrapped.command, wrapped.args, { encoding: 'utf8', timeout: 10000 });
  if (res.status === 0) {
    const line = res.stdout.split('\n').map((l) => l.trim()).find((l) => l.startsWith('0::'));
    const rel = line ? line.slice(3).trim() : null;
    if (rel) serverCgroupDir = `/sys/fs/cgroup${rel.startsWith('/') ? rel : `/${rel}`}`;
  } else {
    probeError = (res.stderr || res.stdout || `exit ${res.status}`).trim();
  }
} else {
  probeError = 'systemd_run_unavailable';
}

const membership = verifyCgroupMembership({
  serverCgroupDir,
  clientCgroupDir: parentCgroupDir,
  parentCgroupDir,
  expectedScopeUnit: wrapped.scopeUnit,
});

const parentMetrics = parentCgroupDir ? readCgroupV2Metrics(parentCgroupDir) : { available: false };
const ancestorCpuMax = parentCgroupDir ? readAncestorCpuMax(parentCgroupDir) : [];

const report = {
  schema: 'nextrush-isolation-check/v1',
  timestamp: new Date().toISOString(),
  systemdRunWrapped: wrapped.wrapped,
  scopeUnit: wrapped.scopeUnit,
  probeError,
  membership,
  parentCgroupAvailable: parentMetrics.available,
  ancestorCpuMax,
};

if (wantJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Isolation: ${membership.isolated ? 'VERIFIED' : 'FAILED'} (${membership.status})`);
  console.log(`  parent cgroup: ${parentCgroupDir ?? 'unavailable'}`);
  console.log(`  scoped cgroup: ${serverCgroupDir ?? 'unavailable'}`);
  if (membership.reason) console.log(`  reason: ${membership.reason}`);
  if (probeError) console.log(`  probeError: ${probeError}`);
}

process.exitCode = membership.isolated ? 0 : 1;
