#!/usr/bin/env node
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';

import { METRICS_INTERVAL_MS, PORT } from '../catalog/constants.js';
import { FRAMEWORKS } from '../catalog/frameworks.js';
import { runtimeOf } from '../src/exec/runtimes.js';
import { startServer, stopServer } from '../src/exec/server.js';
import { allocateServerOnlyPin } from '../src/exec/system.js';
import { finalizeSessionMetrics } from '../src/measure/bench-exec.js';
import { startMetricsSampling } from '../src/measure/metrics.js';
import { readListenBacklog } from '../src/measure/parity.js';

const AGENT_PORT = Number.parseInt(process.env.NB_AGENT_PORT || '8081', 10);
const AGENT_HOST = process.env.NB_AGENT_HOST || '0.0.0.0';
const AGENT_TOKEN = process.env.NB_AGENT_TOKEN || '';
const RUNTIME_LOCK = process.env.NB_RUNTIME_LOCK?.trim() || null;

let active = null;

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
  const metrics = finalizeSessionMetrics(current.metrics, current.handle, { warnOnStarved });
  await stopServer(current.handle);
  return metrics;
}

const server = http.createServer(async (req, res) => {
  if (!isAuthorized(req)) {
    return sendJson(res, 401, { ok: false, code: 'E_UNAUTHORIZED', message: 'Invalid x-nb-token' });
  }

  const url = (req.url || '/').split('?')[0];

  try {
    if (req.method === 'GET' && url === '/health') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        runtimeLock: RUNTIME_LOCK,
        activeFramework: active?.frameworkId ?? null,
      });
    }

    if (req.method === 'POST' && url === '/start') {
      const body = await readJsonBody(req);
      const frameworkId = String(body.frameworkId || '');
      const fw = FRAMEWORKS[frameworkId];
      if (!fw) {
        return sendJson(res, 400, { ok: false, code: 'E_UNKNOWN_FRAMEWORK', message: `Unknown framework: ${frameworkId}` });
      }
      const runtime = runtimeOf(fw);
      if (RUNTIME_LOCK && runtime !== RUNTIME_LOCK) {
        return sendJson(res, 409, {
          ok: false,
          code: 'E_RUNTIME_MISMATCH',
          message: `Server agent is locked to runtime "${RUNTIME_LOCK}" and refuses "${frameworkId}" (${runtime}).`,
        });
      }

      await stopActive();

      const port = Number.isInteger(body.port) ? body.port : PORT;
      const pinCores =
        typeof body.pinCores === 'string' && body.pinCores !== ''
          ? body.pinCores
          : allocateServerOnlyPin().serverPin;
      const handle = await startServer(fw.file, port, {
        traceGc: body.traceGc === true,
        pinCores,
        runtime,
        host: '0.0.0.0',
      });
      const backlog = readListenBacklog(port);
      const metrics = startMetricsSampling(handle.child.pid, METRICS_INTERVAL_MS);
      active = { frameworkId, handle, metrics };
      return sendJson(res, 200, { ok: true, frameworkId, runtime, pid: handle.child.pid, port, backlog, pinCores });
    }

    if (req.method === 'POST' && url === '/stop') {
      const body = await readJsonBody(req);
      const metrics = await stopActive({ warnOnStarved: body.warnOnStarved === true });
      return sendJson(res, 200, { ok: true, ...(metrics ?? {}) });
    }

    if (req.method === 'POST' && url === '/shutdown') {
      await stopActive();
      sendJson(res, 200, { ok: true, shuttingDown: true });
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1000).unref();
      return;
    }

    return sendJson(res, 404, { ok: false, message: 'Not found' });
  } catch (err) {
    console.error('[remote-server-agent]', err);
    return sendJson(res, 500, { ok: false, code: 'E_INTERNAL', message: 'Internal server error' });
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await stopActive().catch(() => {});
    process.exit(0);
  });
}

server.listen(AGENT_PORT, AGENT_HOST, () => {
  process.stdout.write(`remote-server-agent listening on ${AGENT_HOST}:${AGENT_PORT} (runtimeLock=${RUNTIME_LOCK ?? 'none'})\n`);
});
