import { spawnSync } from 'node:child_process';

import { hasBinary } from '../core/binary.js';
import { collectBuildFreshness } from '../exec/built-outputs.js';
import { doctorRuntimeSpecs } from '../exec/runtimes.js';
import { DRIVER_REGISTRY, doctorDriverSpecs } from '../drivers/index.js';
import { REPO_ROOT } from '../core/paths.js';
import { resolvePinning } from '../cli/run-plan.js';
import { allocateDisjointPins, checkCpuGovernorAndTurbo, hostLoadAverage, readPhysicalCoreGroups } from '../exec/system.js';
import { listStaleBenchmarkScopes, probeCgroupCapabilities } from '../exec/cgroup-v2.js';
import { readBoottimeMs, readPowerSupplyState, readPsiSnapshot } from '../exec/host-telemetry.js';
import { probePerfCapabilities } from '../exec/perf-capabilities.js';

const HOST_BINARIES = [
  'perf',
  'taskset',
  'hyperfine',
  'strace',
  'pidstat',
  'samply',
  'inferno-collapse-perf',
  'lstopo-no-graphics',
  'bpftool',
  'hotspot',
  'trace-cmd',
  'vegeta',
  'h2load',
];

function readRuntimeVersion(binary) {
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 3000 });
  if (result.status !== 0) return null;
  return /\d+\.\d+\.\d+[\w.-]*/.exec(result.stdout)?.[0] ?? null;
}

export function readLiveProbes() {
  const driverSpecs = doctorDriverSpecs();
  const runtimeSpecs = doctorRuntimeSpecs();
  const binaries = [...driverSpecs.map((spec) => spec.binary), ...HOST_BINARIES, ...runtimeSpecs.map((spec) => spec.binary)];
  const installed = new Set(binaries.filter((name) => hasBinary(name)));
  const versions = {};
  for (const spec of driverSpecs) {
    if (installed.has(spec.binary)) versions[spec.binary] = DRIVER_REGISTRY[spec.id].getVersion();
  }
  for (const spec of runtimeSpecs) {
    if (installed.has(spec.binary)) versions[spec.binary] = readRuntimeVersion(spec.binary);
  }

  const { governors, turboDisabled } = checkCpuGovernorAndTurbo();
  const pinning = resolvePinning({});
  const reservedPin = pinning.pinCores ? (allocateDisjointPins().reservedPin ?? null) : null;
  const perfCapabilities = probePerfCapabilities();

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
    perfEventParanoid: perfCapabilities.perfEventParanoid,
    unprivilegedBpfDisabled: perfCapabilities.unprivilegedBpfDisabled,
    perfCapabilities,
    cgroupCapabilities: probeCgroupCapabilities(),
    psiIoAvailable: Boolean(readPsiSnapshot().io),
    boottimeAvailable: readBoottimeMs() !== null,
    powerSupply: readPowerSupplyState(),
    staleScopes: listStaleBenchmarkScopes(),
  };
}
