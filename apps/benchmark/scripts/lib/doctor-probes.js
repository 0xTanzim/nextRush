import { spawnSync } from 'node:child_process';

import { hasBinary } from './binary.js';
import { collectBuildFreshness } from './built-outputs.js';
import { DRIVER_REGISTRY } from './drivers/index.js';
import { REPO_ROOT } from './paths.js';
import { resolvePinning } from './run-plan.js';
import { allocateDisjointPins, checkCpuGovernorAndTurbo, hostLoadAverage, readPhysicalCoreGroups } from './system.js';

const BINARIES = ['wrk', 'oha', 'k6', 'taskset', 'perf', 'bun', 'deno'];
const DRIVER_BINARIES = ['wrk', 'oha', 'k6'];

function readRuntimeVersion(binary) {
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 3000 });
  if (result.status !== 0) return null;
  return /\d+\.\d+\.\d+[\w.-]*/.exec(result.stdout)?.[0] ?? null;
}

export function readLiveProbes() {
  const installed = new Set(BINARIES.filter((name) => hasBinary(name)));
  const versions = {};
  for (const name of DRIVER_BINARIES) {
    if (installed.has(name)) versions[name] = DRIVER_REGISTRY[name].getVersion();
  }
  for (const name of ['bun', 'deno']) {
    if (installed.has(name)) versions[name] = readRuntimeVersion(name);
  }

  const { governors, turboDisabled } = checkCpuGovernorAndTurbo();
  const pinning = resolvePinning({});
  const reservedPin = pinning.pinCores ? (allocateDisjointPins().reservedPin ?? null) : null;

  return {
    platform: process.platform,
    nodeVersion: process.version,
    installed,
    versions,
    hostLoadAvg: hostLoadAverage(),
    governors,
    turboDisabled,
    buildFreshness: collectBuildFreshness(REPO_ROOT),
    pinning: { ...pinning, reservedPin },
    physicalCores: readPhysicalCoreGroups().length,
  };
}
