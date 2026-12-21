import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';

import {
  execDetached,
  getActiveProcessGroupCount,
  getFreePort,
  isPortListening,
  killProcessGroup,
  raceReady,
  spawnDetached,
} from '../../exec/process-supervisor.js';

test('isPortListening detects an occupied port and getFreePort finds a free port', async () => {
  const freePort = await getFreePort('127.0.0.1');
  assert.ok(freePort > 0);
  assert.equal(await isPortListening(freePort, '127.0.0.1'), false);

  const srv = net.createServer();
  await new Promise((r) => srv.listen(freePort, '127.0.0.1', r));
  try {
    assert.equal(await isPortListening(freePort, '127.0.0.1'), true);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('raceReady aborts immediately when child crashes early instead of polling full timeout', async () => {
  const port = await getFreePort('127.0.0.1');
  const child = spawnDetached('node', ['-e', 'console.error("boom"); process.exit(2);'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  const t0 = Date.now();
  await assert.rejects(
    raceReady({
      child,
      url: `http://127.0.0.1:${port}/`,
      timeoutMs: 10_000,
      pollIntervalMs: 50,
      getStderr: () => stderr,
    }),
    /exited early/
  );
  assert.ok(Date.now() - t0 < 2000, 'must fail fast on child exit rather than waiting timeoutMs');
});

test('killProcessGroup terminates detached children within bounded grace window', async () => {
  const child = spawnDetached('node', ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  });
  assert.ok(getActiveProcessGroupCount() >= 1);

  const t0 = Date.now();
  await killProcessGroup(child, 300);
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test('execDetached reaps process group on timeout and leaves zero active PGIDs', async () => {
  await assert.rejects(
    execDetached('node', ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 150 }),
    /timed out after 150 ms/
  );
  assert.equal(getActiveProcessGroupCount(), 0);
});

test('B1-03: execDetached timeout kills descendant holding stdout/stderr open and leaves zero active PGIDs', async () => {
  await assert.rejects(
    execDetached('sh', ['-c', 'sleep 30 & wait'], { timeoutMs: 200 }),
    /timed out after 200 ms/
  );
  assert.equal(getActiveProcessGroupCount(), 0);
});

test('B1-03: killProcessGroup is idempotent and handles leader exit with SIGTERM-ignoring descendant', async () => {
  const child = spawnDetached(
    'sh',
    ['-c', 'trap "" TERM; sleep 30 >/dev/null 2>&1 & echo $!; exit 0'],
    { stdio: ['ignore', 'pipe', 'ignore'] }
  );
  let out = '';
  child.stdout.on('data', (d) => {
    out += d.toString();
  });
  await new Promise((r) => child.once('exit', r));
  await new Promise((r) => setTimeout(r, 50));
  const pid = Number.parseInt(out.trim(), 10);
  const alive = (p) => {
    try {
      process.kill(p, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    await killProcessGroup(child, 150);
    await killProcessGroup(child, 100);
    assert.equal(alive(pid), false);
    assert.equal(getActiveProcessGroupCount(), 0);
  } finally {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
    }
  }
});

test('B1-03: execDetached handles spawn error before PID registration cleanly', async () => {
  await assert.rejects(execDetached('__nonexistent_binary_nr_test__', [], { timeoutMs: 500 }));
  assert.equal(getActiveProcessGroupCount(), 0);
});
