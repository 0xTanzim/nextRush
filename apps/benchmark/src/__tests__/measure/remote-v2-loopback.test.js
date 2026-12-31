import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';
import {
  REMOTE_AGENT_SCHEMA_V2,
  combineRemoteCellEvidence,
  computeClockSync,
} from '../../core/remote-protocol.js';
import { CELL_STATUS, RUN_MODES } from '../../core/policy.js';

const AGENT_SCRIPT = join(ROOT_DIR, 'scripts/remote-server-agent.js');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function waitForPidExit(pid, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await delay(50);
  }
  return !isPidAlive(pid);
}

async function spawnAgent({ token = 'loopback-test-token' } = {}) {
  const child = spawn(process.execPath, [AGENT_SCRIPT], {
    env: {
      ...process.env,
      NB_AGENT_HOST: '127.0.0.1',
      NB_AGENT_PORT: '0',
      NB_AGENT_TOKEN: token,
      NB_RUNTIME_LOCK: 'node',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`remote-server-agent startup timed out. stdout=${stdout} stderr=${stderr}`));
    }, 5000);
    const onData = (chunk) => {
      stdout += chunk.toString('utf8');
      const match = /listening on 127\.0\.0\.1:(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve(Number.parseInt(match[1], 10));
      }
    };
    child.stdout.on('data', onData);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`remote-server-agent exited early (code=${code}, signal=${signal}). stderr=${stderr}`));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const request = async (method, path, body = undefined) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'x-nb-token': token,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  };

  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      await request('POST', '/shutdown', {});
    } catch {
    }
    const exited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve(true);
      });
      if (child.exitCode !== null || child.signalCode !== null) {
        clearTimeout(timer);
        resolve(true);
      }
    });
    if (!exited) {
      child.kill('SIGKILL');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };

  return { child, baseUrl, port, request, close, getStderr: () => stderr };
}

test('remote-server-agent v2 loopback lifecycle runs health, clock-sync, start, heartbeat, cell begin/end, and stop cleanly', async () => {
  const agent = await spawnAgent();
  let serverPid = null;
  try {
    const targetPort = await getFreePort();
    const health = await agent.request('GET', '/v2/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.protocolVersion, REMOTE_AGENT_SCHEMA_V2);
    assert.ok(typeof health.data.bootId === 'string' && health.data.bootId.length > 0);

    const clockSamples = [];
    for (let i = 0; i < 3; i += 1) {
      const t1 = Date.now();
      const syncRes = await agent.request('POST', '/v2/session/clock-sync', { t1ClientWallMs: t1 });
      const t4 = Date.now();
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.data.ok, true);
      clockSamples.push({ t1, t2: syncRes.data.t2ServerWallMs, t3: syncRes.data.t3ServerWallMs, t4 });
    }
    const clockSync = computeClockSync(clockSamples);
    assert.equal(clockSync.method, 'ntp_4ts_median');
    assert.equal(clockSync.sampleCount, 3);
    assert.ok(Number.isFinite(clockSync.uncertaintyMs));
    assert.ok(clockSync.uncertaintyMs >= 0 && clockSync.uncertaintyMs < 250);

    const startRes = await agent.request('POST', '/start', {
      frameworkId: 'raw-node',
      port: targetPort,
      mode: RUN_MODES.CONTROLLED,
      leaseTtlMs: 10_000,
    });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.data.ok, true);
    assert.equal(startRes.data.protocolVersion, REMOTE_AGENT_SCHEMA_V2);
    assert.ok(startRes.data.sessionId);
    assert.equal(startRes.data.bootId, health.data.bootId);
    if (process.platform === 'linux') {
      assert.equal(startRes.data.placement?.placementStrength, 'cgroup_contained');
    }
    serverPid = startRes.data.pid;
    assert.equal(isPidAlive(serverPid), true);

    const hbRes = await agent.request('POST', '/v2/session/heartbeat', {
      sessionId: startRes.data.sessionId,
      leaseTtlMs: 10_000,
    });
    assert.equal(hbRes.status, 200);
    assert.equal(hbRes.data.ok, true);
    assert.equal(hbRes.data.bootId, startRes.data.bootId);

    const cellId = 'loopback|hello|1';
    const beginRes = await agent.request('POST', '/v2/cell/begin', {
      cellId,
      scenarioId: 'hello',
      connections: 1,
    });
    assert.equal(beginRes.status, 200);
    assert.equal(beginRes.data.ok, true);
    assert.equal(beginRes.data.bootId, startRes.data.bootId);

    await delay(120);

    const endRes = await agent.request('POST', '/v2/cell/end', { cellId });
    assert.equal(endRes.status, 200);
    assert.equal(endRes.data.ok, true);
    assert.equal(endRes.data.bootId, startRes.data.bootId);
    assert.ok(endRes.data.serverCellEvidence);
    assert.equal(endRes.data.serverCellEvidence.cellId, cellId);
    if (process.platform === 'linux') {
      assert.equal(
        (endRes.data.serverCellEvidence.validity?.reasonCodes ?? []).includes('UNVERIFIED_PLACEMENT'),
        false
      );
    }

    const stopRes = await agent.request('POST', '/stop', { warnOnStarved: false });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.data.ok, true);
    assert.equal(await waitForPidExit(serverPid), true, `server PID ${serverPid} should exit after /stop`);
    serverPid = null;

    const statusAfter = await agent.request('GET', '/v2/session/status');
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.data.active, null);
  } finally {
    if (serverPid && isPidAlive(serverPid)) {
      try {
        process.kill(serverPid, 'SIGKILL');
      } catch {
      }
    }
    await agent.close();
  }
});

test('combineRemoteCellEvidence marks client-clean + server-contaminated as INVALID_CONTAMINATED with REMOTE_SERVER_CONTAMINATED', () => {
  const cleanClient = { validity: { status: CELL_STATUS.VALID, reasonCodes: [] } };
  const contaminatedServer = {
    validity: { status: CELL_STATUS.INVALID_CONTAMINATED, reasonCodes: ['SERVER_FOREIGN_CPU_CONTENTION'] },
  };
  const combined = combineRemoteCellEvidence(cleanClient, contaminatedServer, {
    mode: RUN_MODES.CONTROLLED,
    clockSync: { uncertaintyMs: 5 },
  });
  assert.equal(combined.status, CELL_STATUS.INVALID_CONTAMINATED);
  assert.ok(combined.reasonCodes.includes('REMOTE_SERVER_CONTAMINATED'));
  assert.ok(combined.reasonCodes.includes('SERVER_FOREIGN_CPU_CONTENTION'));
});

test('remote-server-agent auto-stops active server when lease TTL expires', async () => {
  const agent = await spawnAgent();
  let serverPid = null;
  try {
    const targetPort = await getFreePort();
    const startRes = await agent.request('POST', '/start', {
      frameworkId: 'raw-node',
      port: targetPort,
      mode: RUN_MODES.DEVELOPER,
      leaseTtlMs: 250,
    });
    assert.equal(startRes.status, 200);
    serverPid = startRes.data.pid;
    assert.equal(isPidAlive(serverPid), true);

    const exited = await waitForPidExit(serverPid, 3000);
    assert.equal(exited, true, `server PID ${serverPid} should auto-stop after lease TTL expiry`);
    serverPid = null;

    const status = await agent.request('GET', '/v2/session/status');
    assert.equal(status.status, 200);
    assert.equal(status.data.active, null);
  } finally {
    if (serverPid && isPidAlive(serverPid)) {
      try {
        process.kill(serverPid, 'SIGKILL');
      } catch {
      }
    }
    await agent.close();
  }
});

test('remote-server-agent stops active server cleanly on SIGTERM', async () => {
  const agent = await spawnAgent();
  let serverPid = null;
  try {
    const targetPort = await getFreePort();
    const startRes = await agent.request('POST', '/start', {
      frameworkId: 'raw-node',
      port: targetPort,
      mode: RUN_MODES.DEVELOPER,
      leaseTtlMs: 10_000,
    });
    assert.equal(startRes.status, 200);
    serverPid = startRes.data.pid;
    assert.equal(isPidAlive(serverPid), true);

    const agentExit = new Promise((resolve) => {
      agent.child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    agent.child.kill('SIGTERM');
    const exitInfo = await Promise.race([
      agentExit,
      delay(4000).then(() => {
        throw new Error('remote-server-agent did not exit after SIGTERM');
      }),
    ]);
    assert.equal(exitInfo.code, 0, `expected exit code 0 on SIGTERM, got ${JSON.stringify(exitInfo)}`);
    assert.equal(await waitForPidExit(serverPid, 3000), true, `server PID ${serverPid} should exit on SIGTERM`);
    serverPid = null;
  } finally {
    if (serverPid && isPidAlive(serverPid)) {
      try {
        process.kill(serverPid, 'SIGKILL');
      } catch {
      }
    }
    await agent.close();
  }
});
