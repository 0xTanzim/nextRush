import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { sleep } from '../core/time.js';
import { readBootId } from './system.js';

const MAX_TAIL_BYTES = 65_536;
const activePgids = new Map();
const cleanupHooks = new Set();
let reaperInstalled = false;

export function registerCleanupHook(fn) {
  if (typeof fn !== 'function') return () => {};
  cleanupHooks.add(fn);
  installSignalReaper();
  return () => cleanupHooks.delete(fn);
}

async function runCleanupHooks(timeoutMs = 3000) {
  for (const fn of [...cleanupHooks]) {
    cleanupHooks.delete(fn);
    try {
      await Promise.race([
        Promise.resolve().then(() => fn()),
        sleep(timeoutMs),
      ]);
    } catch {
    }
  }
}

function readProcStatMeta(pid) {
  if (process.platform !== 'linux' || typeof pid !== 'number' || pid <= 0) return null;
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = raw.lastIndexOf(')');
    if (closeParen < 0) return null;
    const fields = raw.slice(closeParen + 2).trim().split(/\s+/);
    const state = fields[0] ?? null;
    const pgrp = Number.parseInt(fields[2], 10);
    const starttime = Number.parseInt(fields[19], 10);
    return {
      state,
      pgrp: Number.isInteger(pgrp) ? pgrp : null,
      starttime: Number.isInteger(starttime) ? starttime : null,
    };
  } catch {
    return null;
  }
}

function hasLiveMemberInPgid(pgid) {
  if (process.platform !== 'linux') return null;
  try {
    const entries = readdirSync('/proc');
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      const meta = readProcStatMeta(Number.parseInt(entry, 10));
      if (!meta || meta.pgrp !== pgid) continue;
      if (meta.state !== 'Z' && meta.state !== 'X') return true;
    }
    return false;
  } catch {
    return null;
  }
}

function isProcessGroupAlive(pgid) {
  if (typeof pgid !== 'number' || pgid <= 0) return false;
  const linuxLive = hasLiveMemberInPgid(pgid);
  if (linuxLive !== null) return linuxLive;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    if (err?.code === 'EPERM') return true;
    return false;
  }
}

export function reapAllProcessGroups() {
  for (const [pgid, meta] of [...activePgids.entries()]) {
    if (meta?.starttime !== null && meta?.starttime !== undefined) {
      const current = readProcStatMeta(pgid);
      if (current && current.starttime !== null && current.starttime !== meta.starttime) {
        activePgids.delete(pgid);
        continue;
      }
    }
    if (!isProcessGroupAlive(pgid)) {
      activePgids.delete(pgid);
      continue;
    }
    try {
      process.kill(-pgid, 'SIGKILL');
    } catch {
      try {
        process.kill(pgid, 'SIGKILL');
      } catch {
      }
    }
    if (!isProcessGroupAlive(pgid)) {
      activePgids.delete(pgid);
    }
  }
}

export function installSignalReaper() {
  if (reaperInstalled) return;
  reaperInstalled = true;

  const onSignal = (signal) => {
    const code = signal === 'SIGINT' ? 130 : 143;
    runCleanupHooks(3000).finally(() => {
      reapAllProcessGroups();
      process.exit(code);
    });
  };
  process.once('SIGINT', () => onSignal('SIGINT'));
  process.once('SIGTERM', () => onSignal('SIGTERM'));
  process.on('exit', reapAllProcessGroups);
}

export function appendTail(current, chunk, maxBytes = MAX_TAIL_BYTES) {
  const next = current + chunk;
  return next.length > maxBytes ? next.slice(next.length - maxBytes) : next;
}

export function isPortListening(port, host = '127.0.0.1', timeoutMs = 200) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    const done = (listening) => {
      sock.removeAllListeners();
      sock.destroy();
      resolve(listening);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

export function getFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export function spawnDetached(command, args, options = {}) {
  installSignalReaper();
  const child = spawn(command, args, {
    ...options,
    detached: true,
  });
  if (typeof child.pid === 'number' && child.pid > 0) {
    const statMeta = readProcStatMeta(child.pid);
    activePgids.set(child.pid, { starttime: statMeta?.starttime ?? null });
    child.once('exit', () => {
      if (!isProcessGroupAlive(child.pid)) {
        activePgids.delete(child.pid);
      }
    });
  }
  return child;
}

export function killProcessGroup(
  child,
  graceMs = 800,
  { expectedStarttime = null, expectedBootId = null } = {}
) {
  if (!child || typeof child.pid !== 'number') return Promise.resolve();
  const pid = child.pid;
  const bootIdNow = readBootId();
  if (expectedBootId && bootIdNow && expectedBootId !== bootIdNow) {
    activePgids.delete(pid);
    return Promise.resolve();
  }
  if (typeof expectedStarttime === 'number' && Number.isFinite(expectedStarttime)) {
    const startNow = readProcStatMeta(pid)?.starttime ?? null;
    if (startNow !== null && startNow !== expectedStarttime) {
      activePgids.delete(pid);
      return Promise.resolve();
    }
  }
  const groupAlive = isProcessGroupAlive(pid);
  if (!groupAlive) {
    activePgids.delete(pid);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    let pollTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (!isProcessGroupAlive(pid)) {
        activePgids.delete(pid);
      }
      setTimeout(resolve, 50);
    };

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      if (!isProcessGroupAlive(pid)) {
        finish();
        return;
      }
      try {
        child.kill('SIGTERM');
      } catch {
        finish();
        return;
      }
    }

    pollTimer = setInterval(() => {
      if (!isProcessGroupAlive(pid)) {
        finish();
      }
    }, 25);
    pollTimer.unref?.();

    killTimer = setTimeout(() => {
      if (isProcessGroupAlive(pid)) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
          }
        }
      }
      setTimeout(finish, 25);
    }, graceMs);
  });
}

export async function raceReady({ child, url, timeoutMs = 20_000, pollIntervalMs = 100, getStderr = () => '' }) {
  let exited = false;
  let exitDetail = '';

  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitDetail = `exited early (code=${code}, signal=${signal ?? 'none'})`;
      resolve({ ok: false, reason: exitDetail });
    });
    child.once('error', (err) => {
      exited = true;
      exitDetail = `spawn error: ${err.message}`;
      resolve({ ok: false, reason: exitDetail });
    });
  });

  const pollPromise = (async () => {
    const deadline = Date.now() + timeoutMs;
    while (!exited && Date.now() < deadline) {
      try {
        await fetch(url, { signal: AbortSignal.timeout(1000) });
        return { ok: true };
      } catch {
      }
      await sleep(pollIntervalMs);
    }
    return { ok: false, reason: exited ? exitDetail : `timed out after ${timeoutMs} ms` };
  })();

  const outcome = await Promise.race([exitPromise, pollPromise]);
  if (!outcome.ok) {
    const stderr = getStderr().trim();
    const detail = stderr ? `\nStderr tail:\n${stderr}` : '';
    throw new Error(`Server failed readiness (${outcome.reason})${detail}`);
  }
  return true;
}

export function getActiveProcessGroupCount() {
  return activePgids.size;
}

export function execDetached(command, args, { timeoutMs = 60_000, maxBuffer = 16 * 1024 * 1024, env, onSpawn = null, abortSignal = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnDetached(command, args, {
      ...(env ? { env } : {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (typeof onSpawn === 'function') {
      try {
        onSpawn(child);
      } catch {
      }
    }

    const stdoutChunks = [];
    let stdoutBytes = 0;
    let stderrTail = '';
    let settled = false;
    let timer = null;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      killProcessGroup(child, 500).finally(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        reject(err);
      });
    };

    child.stdout?.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBuffer) {
        fail(new Error(`${command} stdout exceeded ${maxBuffer} bytes`));
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr?.on('data', (chunk) => {
      stderrTail = appendTail(stderrTail, chunk.toString());
    });

    const onAbort = () => {
      const abortErr = new Error(`${command} aborted`);
      abortErr.code = 'E_ABORTED';
      fail(abortErr);
    };
    if (abortSignal) {
      if (abortSignal.aborted) {
        onAbort();
        return;
      }
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    child.once('error', (err) => fail(err));

    child.once('close', (code, signal) => {
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      if (code === 0) {
        resolve({ stdout, stderr: stderrTail });
      } else {
        const detail = stderrTail.trim() ? `\n${stderrTail.trim()}` : '';
        reject(new Error(`${command} exited with code=${code} signal=${signal ?? 'none'}${detail}`));
      }
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        fail(new Error(`${command} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      timer.unref?.();
    }
  });
}
