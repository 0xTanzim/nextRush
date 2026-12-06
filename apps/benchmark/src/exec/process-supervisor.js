/**
 * ProcessSupervisor — deadlock-free, zero-orphan subprocess lifecycle manager.
 *
 * Guarantees:
 * 1. Pre-spawn TCP occupancy check (`isPortListening`) prevents zombie port hijacking.
 * 2. Detached process groups (`detached: true`) + global PGID registry ensure
 *    SIGINT/SIGTERM/exit reaps every server, taskset wrapper, and load driver.
 * 3. `raceReady` aborts readiness polling immediately on early child exit.
 * 4. Bounded 64 KB stdout/stderr tail capture prevents pipe/memory bloat.
 * 5. Fast bounded teardown (`SIGTERM` -> `SIGKILL` after 800 ms) avoids 5s keep-alive stalls.
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import { sleep } from '../core/time.js';

const MAX_TAIL_BYTES = 65_536;
const activePgids = new Set();
let reaperInstalled = false;

export function reapAllProcessGroups() {
  for (const pgid of [...activePgids]) {
    try {
      process.kill(-pgid, 'SIGKILL');
    } catch {
      try {
        process.kill(pgid, 'SIGKILL');
      } catch {
        // already dead
      }
    }
    activePgids.delete(pgid);
  }
}

export function installSignalReaper() {
  if (reaperInstalled) return;
  reaperInstalled = true;

  const onSignal = (signal) => {
    reapAllProcessGroups();
    process.exit(signal === 'SIGINT' ? 130 : 143);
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
    activePgids.add(child.pid);
    child.once('exit', () => {
      activePgids.delete(child.pid);
    });
  }
  return child;
}

export function killProcessGroup(child, graceMs = 800) {
  if (!child || typeof child.pid !== 'number') return Promise.resolve();
  const pid = child.pid;
  if (child.exitCode !== null || child.signalCode !== null) {
    activePgids.delete(pid);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      activePgids.delete(pid);
      if (killTimer) clearTimeout(killTimer);
      setTimeout(resolve, 100);
    };

    child.once('exit', finish);

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        finish();
        return;
      }
    }

    killTimer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // already dead
        }
      }
      finish();
    }, graceMs);
    killTimer.unref?.();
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
        // not ready yet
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

/**
 * Execute a short-lived command in a detached process group with strict stdout/stderr
 * caps and guaranteed PGID reaping on timeout or parent signal.
 */
export function execDetached(command, args, { timeoutMs = 60_000, maxBuffer = 16 * 1024 * 1024, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnDetached(command, args, {
      ...(env ? { env } : {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks = [];
    let stdoutBytes = 0;
    let stderrTail = '';
    let settled = false;
    let timer = null;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      killProcessGroup(child, 500).finally(() => reject(err));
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

    child.once('error', (err) => fail(err));

    child.once('close', (code, signal) => {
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
