import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  LISTEN_HOST,
  SERVER_POLL_INTERVAL_MS,
  SERVER_START_TIMEOUT_MS,
} from '../../catalog/constants.js';
import { SERVERS_DIR } from '../core/paths.js';
import {
  appendTail,
  isPortListening,
  killProcessGroup,
  raceReady,
  spawnDetached,
} from './process-supervisor.js';
import { wrapWithTaskset } from './pinning.js';
import {
  isScopeUnitActive,
  probeCgroupCapabilities,
  resolveProcessCgroupV2Dir,
  stopScopeUnit,
  verifyCgroupMembership,
  verifyPlacement,
  verifyScopeEmpty,
  wrapWithSystemdUserScope,
} from './cgroup-v2.js';
import { DEFAULT_RUNTIME, getRuntime } from './runtimes.js';

const MAX_GC_EVENTS = 50_000;

const GC_TRACE_PATTERN =
  /\[(\d+):[^\]]*\]\s+(\d+)\s+ms:\s+(Scavenge|Mark-Compact|Mark-compact|MinorGC|MajorGC)\s+[\d.]+\s+\([\d.]+\)\s+->\s+[\d.]+\s+\([\d.]+\)\s+MB,(?:\s+pooled:\s+[\d.]+\s+MB,)?\s+([\d.]+)\s+\/\s+([\d.]+)\s+ms/g;

function collectGcEvents(chunk, sink) {
  if (sink.length >= MAX_GC_EVENTS) return;
  for (const m of chunk.matchAll(GC_TRACE_PATTERN)) {
    if (sink.length >= MAX_GC_EVENTS) break;
    sink.push({
      timestamp: parseInt(m[2], 10),
      type: m[3],
      pauseMs: parseFloat(m[4]),
      totalMs: parseFloat(m[5]),
    });
  }
}

export async function startServer(
  serverFile,
  port = 8080,
  {
    traceGc = false,
    pinCores = null,
    runtime = DEFAULT_RUNTIME,
    host = LISTEN_HOST,
    env = {},
    cgroupOptions = null,
    onSpawn = null,
  } = {}
) {
  const serverPath = join(SERVERS_DIR, serverFile);
  if (!existsSync(serverPath)) {
    throw new Error(`Server file not found: ${serverPath}`);
  }

  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  if (await isPortListening(port, probeHost)) {
    throw new Error(
      `Port ${probeHost}:${port} is already accepting connections (stale zombie server?). Stop the existing listener before benchmarking.`
    );
  }

  const launched = getRuntime(runtime).launch(serverPath, { traceGc });
  const pinned = wrapWithTaskset(launched.command, launched.args, pinCores, { label: 'Server' });
  const scoped = cgroupOptions?.enabled
    ? wrapWithSystemdUserScope(pinned.command, pinned.args, {
        scopeUnit: cgroupOptions.scopeUnit,
        cpuWeight: cgroupOptions.cpuWeight ?? null,
        ioWeight: cgroupOptions.ioWeight ?? null,
        cpuQuota: cgroupOptions.cpuQuota ?? null,
      })
    : { wrapped: false, scopeUnit: null, command: pinned.command, args: pinned.args };

  const child = spawnDetached(scoped.command, scoped.args, {
    env: { ...process.env, PORT: String(port), BENCH_LISTEN_HOST: host, NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (typeof onSpawn === 'function') {
    onSpawn({ child, scopeUnit: scoped.scopeUnit });
  }

  const gcEvents = [];
  let stderr = '';
  child.stderr.on('data', (data) => {
    const line = data.toString();
    stderr = appendTail(stderr, line);
    collectGcEvents(line, gcEvents);
  });

  child.stdout.on('data', (data) => {
    collectGcEvents(data.toString(), gcEvents);
  });

  try {
    await raceReady({
      child,
      url: `http://${probeHost}:${port}/`,
      timeoutMs: SERVER_START_TIMEOUT_MS,
      pollIntervalMs: SERVER_POLL_INTERVAL_MS,
      getStderr: () => stderr,
    });
  } catch (err) {
    await killProcessGroup(child, 500);
    if (scoped.scopeUnit) stopScopeUnit(scoped.scopeUnit);
    throw new Error(`Server ${serverFile} failed to start: ${err.message}`);
  }

  const cgroupDir = scoped.scopeUnit ? resolveProcessCgroupV2Dir(child.pid) : null;
  const membership = scoped.scopeUnit
    ? verifyCgroupMembership({
        serverCgroupDir: cgroupDir,
        parentCgroupDir: resolveProcessCgroupV2Dir(process.pid),
        expectedScopeUnit: scoped.scopeUnit,
      })
    : { isolated: false };
  const cgroupProcsVerified = Boolean(
    membership.isolated && cgroupDir && !verifyScopeEmpty(cgroupDir).empty
  );
  const capabilities = cgroupOptions?.capabilities ?? probeCgroupCapabilities();
  const placement = verifyPlacement({
    server: {
      pid: child.pid,
      expectedPin: pinCores,
      scopeUnit: scoped.scopeUnit,
      cgroupDir,
      cgroupProcsVerified,
    },
    capabilities,
  });

  return { child, port, gcEvents, scopeUnit: scoped.scopeUnit, cgroupDir, placement };
}

export async function stopServer(handle, ops = {}) {
  if (!handle?.child) return { cleanupVerified: true, reason: null };
  const killGroup = ops.killProcessGroup ?? killProcessGroup;
  const stopScope = ops.stopScopeUnit ?? stopScopeUnit;
  const verifyEmpty = ops.verifyScopeEmpty ?? verifyScopeEmpty;
  const isActive = ops.isScopeUnitActive ?? isScopeUnitActive;
  await killGroup(handle.child, 800);
  if (handle.scopeUnit) {
    const stopRes = stopScope(handle.scopeUnit);
    const emptyRes = handle.cgroupDir
      ? verifyEmpty(handle.cgroupDir)
      : (() => {
          const active = isActive(handle.scopeUnit);
          if (active === false) return { empty: true, remainingPids: [], reason: 'scope_inactive' };
          if (active === true) return { empty: false, remainingPids: [], reason: 'scope_still_active' };
          return { empty: false, remainingPids: [], reason: 'scope_state_unverified' };
        })();
    if (!(stopRes.stopped && emptyRes.empty)) {
      return { cleanupVerified: false, reason: stopRes.reason ?? emptyRes.reason ?? 'scope_not_empty' };
    }
  }
  return { cleanupVerified: true, reason: null };
}
