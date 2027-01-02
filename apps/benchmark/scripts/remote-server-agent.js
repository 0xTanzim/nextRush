#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';

import { METRICS_INTERVAL_MS, PORT } from '../catalog/constants.js';
import { FRAMEWORKS } from '../catalog/frameworks.js';
import { DEFAULT_POLICY_CONFIG, RUN_MODES, buildScopeUnitName } from '../src/core/policy.js';
import { REMOTE_AGENT_SCHEMA_V2, REMOTE_LEASE_TTL_MS } from '../src/core/remote-protocol.js';
import { readBoottimeMs } from '../src/exec/host-telemetry.js';
import { runtimeOf } from '../src/exec/runtimes.js';
import { installSignalReaper } from '../src/exec/process-supervisor.js';
import { startServer, stopServer } from '../src/exec/server.js';
import { getSystemInfo, readBootId } from '../src/exec/system.js';
import { finalizeSessionMetrics } from '../src/measure/bench-exec.js';
import { parseProcStatProcess, startMetricsSampling } from '../src/measure/metrics.js';
import { readListenBacklog } from '../src/measure/parity.js';
import { createTelemetryCoordinator } from '../src/measure/telemetry-coordinator.js';

const AGENT_PORT = Number.parseInt(process.env.NB_AGENT_PORT || '8081', 10);
const AGENT_HOST = process.env.NB_AGENT_HOST || '127.0.0.1';
const AGENT_TOKEN = process.env.NB_AGENT_TOKEN || '';
const RUNTIME_LOCK = process.env.NB_RUNTIME_LOCK?.trim() || null;

if (AGENT_HOST !== '127.0.0.1' && AGENT_HOST !== '::1' && AGENT_HOST !== 'localhost' && !AGENT_TOKEN) {
  throw new Error(`Refusing to bind remote-server-agent to non-loopback host "${AGENT_HOST}" without NB_AGENT_TOKEN.`);
}

let active = null;
let lifecycleQueue = Promise.resolve();
const runSerialized = (fn) => {
  const next = lifecycleQueue.then(fn, fn);
  lifecycleQueue = next.catch(() => {});
  return next;
};

function isAuthorized(req) {
  if (!AGENT_TOKEN) return true;
  const provided = String(req.headers['x-nb-token'] || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(AGENT_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 64 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

async function stopActive({ warnOnStarved = false } = {}) {
  if (!active) return null;
  const current = active;
  active = null;
  if (current.leaseTimer) {
    clearInterval(current.leaseTimer);
    current.leaseTimer = null;
  }
  const errors = [];
  let metrics = null;
  let cleanup = null;
  try {
    await current.telemetry?.stopAndDrain({ boundary: true });
  } catch (err) {
    errors.push(`telemetry_stop_failed: ${err?.message ?? String(err)}`);
  }
  try {
    metrics = await finalizeSessionMetrics(current.metrics, current.handle, { warnOnStarved });
  } catch (err) {
    errors.push(`metrics_finalize_failed: ${err?.message ?? String(err)}`);
  } finally {
    try {
      cleanup = await stopServer(current.handle);
    } catch (err) {
      errors.push(`server_stop_failed: ${err?.message ?? String(err)}`);
    }
  }
  if (errors.length > 0) {
    const err = new Error(errors.join('; '));
    err.code = 'E_CLEANUP_FAILED';
    err.details = { metrics, cleanup, errors };
    throw err;
  }
  return { ...metrics, cleanup };
}

let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  let exitCode = 0;
  try {
    await runSerialized(() => stopActive());
  } catch (err) {
    exitCode = 1;
    console.error(`[remote-server-agent] cleanup failed on ${signal}:`, err);
  }
  await new Promise((resolve) => {
    const forceTimer = setTimeout(resolve, 1000);
    forceTimer.unref?.();
    server.close(() => {
      clearTimeout(forceTimer);
      resolve();
    });
  });
  process.exit(exitCode);
}

const server = http.createServer(async (req, res) => {
  if (!isAuthorized(req)) {
    return sendJson(res, 401, { ok: false, code: 'E_UNAUTHORIZED', message: 'Invalid x-nb-token' });
  }

  const url = (req.url || '/').split('?')[0];

  try {
    if (req.method === 'GET' && (url === '/health' || url === '/v2/health')) {
      return sendJson(res, 200, {
        ok: true,
        protocolVersion: REMOTE_AGENT_SCHEMA_V2,
        pid: process.pid,
        bootId: readBootId(),
        runtimeLock: RUNTIME_LOCK,
        activeFramework: active?.frameworkId ?? null,
        system: getSystemInfo(),
        clock: { wallMs: Date.now(), monoMs: performance.now(), bootMs: readBoottimeMs() },
      });
    }

    if (req.method === 'POST' && url === '/v2/session/clock-sync') {
      const t2 = Date.now();
      const body = await readJsonBody(req);
      return sendJson(res, 200, {
        ok: true,
        protocolVersion: REMOTE_AGENT_SCHEMA_V2,
        t1ClientWallMs: body.t1ClientWallMs ?? null,
        t2ServerWallMs: t2,
        t3ServerWallMs: Date.now(),
        serverMonoMs: performance.now(),
        serverBootMs: readBoottimeMs(),
      });
    }

    if (req.method === 'POST' && url === '/v2/session/heartbeat') {
      const body = await readJsonBody(req);
      if (!active || (body.sessionId && body.sessionId !== active.sessionId)) {
        return sendJson(res, 404, { ok: false, code: 'E_NO_SESSION', message: 'No matching active session' });
      }
      active.leaseExpiresAtMs = Date.now() + (Number(body.leaseTtlMs) || REMOTE_LEASE_TTL_MS);
      return sendJson(res, 200, {
        ok: true,
        sessionId: active.sessionId,
        leaseExpiresAtMs: active.leaseExpiresAtMs,
        bootId: readBootId(),
      });
    }

    if (req.method === 'GET' && url === '/v2/session/status') {
      return sendJson(res, 200, {
        ok: true,
        protocolVersion: REMOTE_AGENT_SCHEMA_V2,
        bootId: readBootId(),
        active: active ? { sessionId: active.sessionId, frameworkId: active.frameworkId, leaseExpiresAtMs: active.leaseExpiresAtMs } : null,
      });
    }

    if (req.method === 'POST' && url === '/v2/cell/begin') {
      const body = await readJsonBody(req);
      if (!active?.telemetry) {
        return sendJson(res, 409, { ok: false, code: 'E_NO_SESSION', message: 'No active remote session' });
      }
      active.telemetry.beginCell(body.cellId, {
        frameworkId: active.frameworkId,
        scenarioId: body.scenarioId ?? null,
        connections: body.connections ?? null,
      });
      return sendJson(res, 200, { ok: true, cellId: body.cellId, bootId: readBootId(), serverMonoStartMs: performance.now(), serverBootMs: readBoottimeMs() });
    }

    if (req.method === 'POST' && url === '/v2/cell/end') {
      const body = await readJsonBody(req);
      if (!active?.telemetry) {
        return sendJson(res, 409, { ok: false, code: 'E_NO_SESSION', message: 'No active remote session' });
      }
      const serverCellEvidence = await active.telemetry.endCell(body.cellId);
      return sendJson(res, 200, { ok: true, cellId: body.cellId, bootId: readBootId(), serverCellEvidence });
    }

    if (req.method === 'POST' && url === '/start') {
      const body = await readJsonBody(req);
      const frameworkId = String(body.frameworkId || '');
      if (!Object.hasOwn(FRAMEWORKS, frameworkId)) {
        return sendJson(res, 400, { ok: false, code: 'E_UNKNOWN_FRAMEWORK', message: `Unknown framework: ${frameworkId}` });
      }
      const fw = FRAMEWORKS[frameworkId];
      const runtime = runtimeOf(fw);
      if (RUNTIME_LOCK && runtime !== RUNTIME_LOCK) {
        return sendJson(res, 409, {
          ok: false,
          code: 'E_RUNTIME_MISMATCH',
          message: `Server agent is locked to runtime "${RUNTIME_LOCK}" and refuses "${frameworkId}" (${runtime}).`,
        });
      }

      const port = Number.isInteger(body.port) && body.port >= 1 && body.port <= 65535 ? body.port : PORT;
      const result = await runSerialized(async () => {
        await stopActive();
        const mode = body.mode ?? RUN_MODES.DEVELOPER;
        const useCgroup = body.cgroup !== 'off' && process.platform === 'linux';
        const scopeUnit = useCgroup ? buildScopeUnitName(body.runId ?? 'remote', 'server', process.pid) : null;
        const weights = mode === RUN_MODES.CONTROLLED
          ? DEFAULT_POLICY_CONFIG.controlled.cgroupWeights
          : DEFAULT_POLICY_CONFIG.developer.cgroupWeights;
        const handle = await startServer(fw.file, port, {
          traceGc: body.traceGc === true,
          pinCores: body.pinCores ?? null,
          runtime,
          host: '0.0.0.0',
          cgroupOptions: useCgroup
            ? { enabled: true, scopeUnit, cpuWeight: weights.cpuWeight, ioWeight: weights.ioWeight }
            : null,
        });
        const backlog = readListenBacklog(port);
        let expectedStarttime = null;
        if (process.platform === 'linux') {
          try {
            expectedStarttime = parseProcStatProcess(readFileSync(`/proc/${handle.child.pid}/stat`, 'utf8'))?.starttime ?? null;
          } catch {
          }
        }
        const metrics = startMetricsSampling(handle.child.pid, METRICS_INTERVAL_MS, { expectedStarttime });
        const telemetry = createTelemetryCoordinator({
          serverPid: handle.child.pid,
          intervalMs: METRICS_INTERVAL_MS,
          mode,
          hostRole: 'server',
          placementStrength: handle.placement?.placementStrength ?? 'unverified',
        });
        telemetry.start();
        const sessionId = `${frameworkId}-${handle.child.pid}-${Date.now()}`;
        const rawLeaseTtl = Number(body.leaseTtlMs);
        const leaseTtlMs = Number.isFinite(rawLeaseTtl) && rawLeaseTtl > 0 ? rawLeaseTtl : REMOTE_LEASE_TTL_MS;
        const leaseCheckMs = Math.max(50, Math.min(2000, Math.floor(leaseTtlMs / 2)));
        const leaseExpiresAtMs = Date.now() + leaseTtlMs;
        const leaseTimer = setInterval(() => {
          if (active && active.sessionId === sessionId && Date.now() > active.leaseExpiresAtMs) {
            clearInterval(leaseTimer);
            active.leaseTimer = null;
            void runSerialized(() => stopActive({ warnOnStarved: true })).catch((err) => {
              console.error('[remote-server-agent] lease expiry cleanup failed:', err);
            });
          }
        }, leaseCheckMs);
        leaseTimer.unref?.();
        active = { sessionId, frameworkId, handle, metrics, telemetry, leaseExpiresAtMs, leaseTimer };
        return {
          ok: true,
          protocolVersion: REMOTE_AGENT_SCHEMA_V2,
          sessionId,
          bootId: readBootId(),
          frameworkId,
          runtime,
          pid: handle.child.pid,
          port,
          backlog,
          placement: handle.placement ?? null,
          leaseExpiresAtMs,
        };
      });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url === '/stop') {
      const body = await readJsonBody(req);
      const metrics = await runSerialized(() => stopActive({ warnOnStarved: body.warnOnStarved === true }));
      return sendJson(res, 200, { ok: true, ...(metrics ?? {}) });
    }

    if (req.method === 'POST' && url === '/shutdown') {
      await runSerialized(() => stopActive());
      sendJson(res, 200, { ok: true, shuttingDown: true });
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1000).unref();
      return;
    }

    return sendJson(res, 404, { ok: false, message: 'Not found' });
  } catch (err) {
    console.error('[remote-server-agent]', err);
    if (err?.code === 'E_CLEANUP_FAILED') {
      return sendJson(res, 500, { ok: false, code: 'E_CLEANUP_FAILED', message: err.message, details: err.details });
    }
    return sendJson(res, 500, { ok: false, code: 'E_INTERNAL', message: 'Internal server error' });
  }
});

installSignalReaper();
process.removeAllListeners('SIGINT');
process.removeAllListeners('SIGTERM');
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void gracefulShutdown(signal);
  });
}

server.listen(AGENT_PORT, AGENT_HOST, () => {
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : AGENT_PORT;
  process.stdout.write(`remote-server-agent listening on ${AGENT_HOST}:${boundPort} (runtimeLock=${RUNTIME_LOCK ?? 'none'})\n`);
});
