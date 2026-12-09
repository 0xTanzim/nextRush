import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');
const DEV_BIN = resolve(REPO_ROOT, 'packages/dev/bin/nextrush.js');
const FIXTURE_SRC = resolve(REPO_ROOT, 'examples/dev-cli-fixture');
const PORT = '58092';
const STARTUP_TIMEOUT_MS = 15_000;

let child: ChildProcess | undefined;
let workDir: string;

async function waitForBodyOk(url: string, expected: boolean, deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  let lastBody = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      const body = (await res.json()) as { ok: boolean };
      lastBody = JSON.stringify(body);
      if (body.ok === expected) return;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for body.ok === ${expected}; last seen: ${lastBody}`);
}

describe('nextrush dev — restart on file change (task 2.2)', () => {
  beforeEach(() => {
    workDir = mkdtempSync(join(REPO_ROOT, 'examples', '.tmp-dev-restart-'));
    cpSync(FIXTURE_SRC, workDir, {
      recursive: true,
      filter: (src) => !src.includes('node_modules') && !src.includes('/dist'),
    });
    symlinkSync(join(FIXTURE_SRC, 'node_modules'), join(workDir, 'node_modules'), 'junction');
  });

  afterEach(() => {
    if (child?.pid) {
      try {
        if (process.platform === 'win32') {
          execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
          });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
      }
    }
    child = undefined;
    rmSync(workDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  });

  it(
    'reflects a source-file edit after --watch restarts the server',
    async () => {
      child = spawn(process.execPath, [DEV_BIN, 'dev', '--port', PORT], {
        cwd: workDir,
        env: { ...process.env, PORT, NODE_ENV: 'development' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      await waitForBodyOk(`http://127.0.0.1:${PORT}/`, true, STARTUP_TIMEOUT_MS);

      const entryPath = join(workDir, 'src', 'index.ts');
      const original = readFileSync(entryPath, 'utf-8');
      const modified = original.replace('{ ok: true }', '{ ok: false }');
      expect(modified).not.toBe(original);
      writeFileSync(entryPath, modified);

      await waitForBodyOk(`http://127.0.0.1:${PORT}/`, false, STARTUP_TIMEOUT_MS);
    },
    (STARTUP_TIMEOUT_MS + STARTUP_TIMEOUT_MS) + 5_000
  );
});
