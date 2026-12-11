import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');
const DEV_BIN = resolve(REPO_ROOT, 'packages/dev/bin/nextrush.js');
const FIXTURE_DIR = resolve(REPO_ROOT, 'examples/dev-cli-fixture');
const STARTUP_TIMEOUT_MS = 15_000;

let child: ChildProcess | undefined;

afterEach(() => {
  if (child && !child.killed) {
    child.kill('SIGKILL');
  }
  child = undefined;
});

function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        server.close(() => rejectPort(new Error('Failed to allocate ephemeral port')));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

async function waitForHttp(url: string, deadlineMs: number): Promise<Response> {
  const deadline = Date.now() + deadlineMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await fetch(url);
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Timed out waiting for HTTP liveness');
}

describe('nextrush dev — real HTTP liveness and startup integrity', () => {
  it(
    'starts cleanly without ERR_MODULE_NOT_FOUND and serves exact HTTP 200 JSON on an ephemeral port',
    async () => {
      expect(existsSync(DEV_BIN)).toBe(true);
      expect(existsSync(FIXTURE_DIR)).toBe(true);

      const port = String(await allocateEphemeralPort());
      let output = '';
      let exitedEarly = false;

      child = spawn(process.execPath, [DEV_BIN, 'dev', '--port', port], {
        cwd: FIXTURE_DIR,
        env: { ...process.env, PORT: port, NODE_ENV: 'development' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const onData = (chunk: Buffer) => {
        output += chunk.toString('utf8');
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.on('exit', () => {
        exitedEarly = true;
      });

      const res = await waitForHttp(`http://127.0.0.1:${port}/`, STARTUP_TIMEOUT_MS);
      const body = (await res.json()) as { ok?: boolean };

      expect(exitedEarly).toBe(false);
      expect(output).not.toContain('ERR_MODULE_NOT_FOUND');
      expect(output).toContain('NextRush Dev Server');
      expect(res.status).toBe(200);
      expect(body).toEqual({ ok: true });
    },
    STARTUP_TIMEOUT_MS + 5_000,
  );
});
