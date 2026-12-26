import { EXIT } from '../core/exit-codes.js';
import { doctorDriverSpecs } from '../drivers/index.js';
import { doctorRuntimeSpecs } from '../exec/runtimes.js';
import { MAX_HOST_LOAD_AVG_AT_START } from '../gates/publishable.js';

export const DOCTOR_SCHEMA = 'nextrush-benchmark-doctor/v2';

const check = (id, status, message, { fix = null, blocksPublish = false, exitCode = null } = {}) => ({
  id,
  status,
  message,
  fix,
  blocksPublish,
  exitCode,
});

function requiredTool(probes, binary, { id, install }) {
  if (probes.installed.has(binary)) {
    return check(id, 'pass', probes.versions[binary] ?? `${binary} installed`);
  }
  return check(id, 'warn', `${binary} is not installed`, { fix: install, blocksPublish: true });
}

function optionalTool(probes, binary, { id, purpose }) {
  if (probes.installed.has(binary)) {
    return check(id, 'pass', probes.versions[binary] ?? `${binary} installed`);
  }
  return check(id, 'skip', `${binary} is not installed (optional: ${purpose})`);
}

function tasksetCheck(probes) {
  if (probes.platform !== 'linux') {
    return check('tool.taskset', 'skip', 'CPU pinning needs Linux taskset; not available on this platform');
  }
  if (probes.installed.has('taskset')) return check('tool.taskset', 'pass', 'taskset installed');
  return check('tool.taskset', 'warn', 'taskset is not installed, so servers and the load driver cannot be pinned', {
    fix: 'Install util-linux (provides taskset).',
    blocksPublish: true,
  });
}

function loadCheck(probes) {
  const load = probes.hostLoadAvg;
  if (typeof load !== 'number' || !Number.isFinite(load)) {
    return check('host.load', 'warn', 'host load average could not be read, so a quiet host cannot be shown', {
      fix: 'Run on Linux or macOS where os.loadavg() is available.',
      blocksPublish: true,
    });
  }
  if (load > MAX_HOST_LOAD_AVG_AT_START) {
    return check(
      'host.load',
      'warn',
      `host 1-minute load average is ${load}, above the ${MAX_HOST_LOAD_AVG_AT_START} ceiling for a publishable run`,
      { fix: 'Stop competing work and wait for the load average to fall.', blocksPublish: true }
    );
  }
  return check('host.load', 'pass', `host 1-minute load average is ${load}`);
}

function governorCheck(probes) {
  if (probes.platform !== 'linux' || probes.governors.length === 0) {
    return check('host.governor', 'skip', 'CPU governor is not readable on this host');
  }
  if (probes.governors.includes('powersave')) {
    return check(
      'host.governor',
      'warn',
      `CPU governor is ${probes.governors.join(', ')}; frequency scaling adds run-to-run variance`,
      { fix: 'Run `sudo cpupower frequency-set -g performance` yourself; doctor never changes host settings.' }
    );
  }
  return check('host.governor', 'pass', `CPU governor is ${probes.governors.join(', ')}`);
}

function turboCheck(probes) {
  if (probes.turboDisabled === null || probes.turboDisabled === undefined) {
    return check('host.turbo', 'skip', 'turbo state is not readable on this host');
  }
  if (probes.turboDisabled === false) {
    return check('host.turbo', 'warn', 'turbo boost is active; clocks vary with temperature across a long sweep', {
      fix: 'Run `echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo` yourself; doctor never changes host settings.',
    });
  }
  return check('host.turbo', 'pass', 'turbo boost is off');
}

function buildCheck(probes) {
  const build = probes.buildFreshness;
  if (!build?.checked) {
    return check('build.freshness', 'fail', `build outputs could not be verified${build?.error ? `: ${build.error}` : ''}`, {
      fix: 'Run `pnpm build`.',
      blocksPublish: true,
      exitCode: EXIT.ENVIRONMENT,
    });
  }
  if (build.staleCount > 0) {
    return check(
      'build.freshness',
      'warn',
      `${build.staleCount} package build(s) are older than their source: ${build.stale.join(', ')}`,
      { fix: 'Run `pnpm build`.', blocksPublish: true }
    );
  }
  return check('build.freshness', 'pass', `${build.packageCount} package build(s) are newer than their source`);
}

function pinningCheck(probes) {
  const { pinCores, clientPinCores, sharesPhysicalCore, reservedPin } = probes.pinning;
  if (!pinCores || !clientPinCores) {
    return check('pinning.plan', 'warn', 'no automatic CPU pinning plan is available on this host', {
      fix: 'Run on Linux with taskset installed, or pass --pin and --client-pin explicitly.',
      blocksPublish: true,
    });
  }
  const plan = `server ${pinCores} · client ${clientPinCores}${reservedPin ? ` · OS ${reservedPin}` : ''}`;
  if (sharesPhysicalCore) {
    return check('pinning.plan', 'warn', `${plan}; server and client share a physical core`, {
      fix: 'Choose --pin and --client-pin on different physical cores (see thread_siblings_list).',
      blocksPublish: true,
    });
  }
  return check('pinning.plan', 'pass', plan);
}

function driverToolCheck(probes, spec) {
  const id = `tool.${spec.id}`;
  return spec.role === 'required'
    ? requiredTool(probes, spec.binary, { id, install: spec.install })
    : optionalTool(probes, spec.binary, { id, purpose: spec.purpose });
}

function perfCapabilityChecks(probes) {
  const cap = probes.perfCapabilities;
  if (!cap) return [];
  const statCheck = cap.perfStat?.available
    ? check('perf.stat', 'pass', `perf stat -e cycles:u works (${cap.perfStat.permissionMechanism})`)
    : check('perf.stat', cap.perfStat?.status === 'unsupported' ? 'skip' : 'warn', `perf stat unavailable: ${cap.perfStat?.reason ?? 'blocked'}`, {
        fix: 'Install linux perf or check /proc/sys/kernel/perf_event_paranoid (<= 2 for :u counting).',
      });
  const recordCheck = cap.perfRecord?.available
    ? check('perf.record', 'pass', `perf record -e cycles:u works (${cap.perfRecord.permissionMechanism})`)
    : check(
        'perf.record',
        cap.perfRecord?.status === 'unsupported' ? 'skip' : 'warn',
        `perf record blocked (${cap.perfRecord?.reason ?? `perf_event_paranoid=${cap.perfEventParanoid}`})`,
        { fix: 'Run `bash apps/benchmark/scripts/bench-host-prep.sh --apply` only for an explicit diagnostic sampling session, then `--revert`.' }
      );
  return [statCheck, recordCheck];
}

export function diagnose(
  probes,
  { publish = false, driverSpecs = doctorDriverSpecs(), runtimeSpecs = doctorRuntimeSpecs() } = {}
) {
  const checks = [
    ...driverSpecs.map((spec) => driverToolCheck(probes, spec)),
    tasksetCheck(probes),
    optionalTool(probes, 'perf', { id: 'tool.perf', purpose: '--perf / X-Ray Pass 2 PMU counters' }),
    ...perfCapabilityChecks(probes),
    optionalTool(probes, 'hyperfine', { id: 'tool.hyperfine', purpose: 'X-Ray Pass 5 cold-start benchmark' }),
    optionalTool(probes, 'strace', { id: 'tool.strace', purpose: 'X-Ray Pass 5 syscall breakdown' }),
    optionalTool(probes, 'pidstat', { id: 'tool.pidstat', purpose: 'X-Ray Pass 5 scheduler/wait stats' }),
    optionalTool(probes, 'samply', { id: 'tool.samply', purpose: 'X-Ray --native Rust/C++/JIT flamegraph' }),
    optionalTool(probes, 'inferno-collapse-perf', { id: 'tool.inferno', purpose: 'X-Ray --jit-flame folded stack + diff SVG' }),
    optionalTool(probes, 'lstopo-no-graphics', { id: 'tool.hwloc', purpose: 'exact cache/SMT/PCI topology provenance' }),
    optionalTool(probes, 'bpftool', { id: 'tool.bpftool', purpose: 'BPF/BTF inspection (requires sudo)' }),
    optionalTool(probes, 'hotspot', { id: 'tool.hotspot', purpose: 'desktop GUI viewer for perf-jit.data' }),
    optionalTool(probes, 'trace-cmd', { id: 'tool.trace_cmd', purpose: 'ftrace wake-up latency for p99 tail spikes' }),
    optionalTool(probes, 'vegeta', { id: 'tool.vegeta', purpose: 'ad-hoc CLI HTTP rate driver' }),
    optionalTool(probes, 'h2load', { id: 'tool.h2load', purpose: 'HTTP/2 multiplex tail-latency check' }),
    check('runtime.node', 'pass', `Node.js ${probes.nodeVersion}`),
    ...runtimeSpecs.map((spec) =>
      optionalTool(probes, spec.binary, { id: `runtime.${spec.id}`, purpose: spec.purpose })
    ),
    loadCheck(probes),
    governorCheck(probes),
    turboCheck(probes),
    buildCheck(probes),
    pinningCheck(probes),
    ...(probes.cgroupCapabilities
      ? [
          check(
            'cgroup.v2',
            probes.cgroupCapabilities.cgroupV2Mounted && probes.cgroupCapabilities.systemdRunAvailable ? 'pass' : 'warn',
            probes.cgroupCapabilities.cgroupV2Mounted && probes.cgroupCapabilities.systemdRunAvailable
              ? `delegated controllers: ${probes.cgroupCapabilities.delegatedControllers.join(', ') || 'none'}`
              : 'systemd-run or cgroup v2 unavailable; placement degrades to affinity_only/unverified'
          ),
          check(
            'cgroup.cpuset_delegation',
            probes.cgroupCapabilities.cpusetDelegated ? 'pass' : 'warn',
            probes.cgroupCapabilities.cpusetDelegated
              ? 'cpuset controller is delegated in user slice'
              : 'cpuset is NOT delegated in user slice; max placementStrength is cgroup_contained (not isolated_verified)'
          ),
        ]
      : []),
    ...(probes.psiIoAvailable !== undefined
      ? [check('telemetry.psi_io', probes.psiIoAvailable ? 'pass' : 'skip', probes.psiIoAvailable ? '/proc/pressure/io readable' : '/proc/pressure/io unavailable')]
      : []),
    ...(probes.boottimeAvailable !== undefined
      ? [check('clock.boottime', probes.boottimeAvailable ? 'pass' : 'warn', probes.boottimeAvailable ? '/proc/uptime CLOCK_BOOTTIME readable' : '/proc/uptime unavailable; suspend detection uses wall fallback')]
      : []),
    ...(probes.powerSupply
      ? [check('telemetry.power_supply', probes.powerSupply.status === 'measured' ? 'pass' : 'skip', probes.powerSupply.status === 'measured' ? `power source: ${probes.powerSupply.value}` : 'power supply sensors unavailable')]
      : []),
    ...(probes.staleScopes
      ? [
          check(
            'lease.stale_scopes',
            probes.staleScopes.units?.length > 0 ? 'warn' : 'pass',
            probes.staleScopes.units?.length > 0
              ? `${probes.staleScopes.units.length} benchmark scope(s) present: ${probes.staleScopes.units.join(', ')}`
              : 'no stale benchmark scopes found',
            probes.staleScopes.units?.length > 0 ? { fix: 'Inspect ownership or run `node scripts/run.js --recover`.' } : {}
          ),
        ]
      : []),
  ];

  const failing = checks.find((c) => c.status === 'fail');
  const blockers = checks
    .filter((c) => c.blocksPublish && c.status !== 'pass')
    .map(({ id, message, fix }) => ({ id, message, fix }));

  let exitCode = failing ? (failing.exitCode ?? EXIT.ENVIRONMENT) : EXIT.PASS;
  if (publish && exitCode === EXIT.PASS && blockers.length > 0) {
    exitCode = blockers[0].id.startsWith('tool.') ? EXIT.MISSING_TOOL : EXIT.ENVIRONMENT;
  }

  return {
    schema: DOCTOR_SCHEMA,
    ok: !failing,
    developerReady: !failing,
    controlledReady: !failing && blockers.length === 0,
    publishReady: !failing && blockers.length === 0,
    exitCode,
    blockers,
    checks,
  };
}
