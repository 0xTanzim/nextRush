import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { generateProject } from '../generator.js';
import type { ProjectOptions } from '../types.js';
import { writeFiles } from '../utils.js';
import { seedAllPackageVersions } from './test-helpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../../../');
const FIXTURE_NODE_MODULES = join(WORKSPACE_ROOT, 'examples', 'dev-cli-fixture', 'node_modules');
const SWC_LOADER = join(WORKSPACE_ROOT, 'packages', 'dev', 'dist', 'loaders', 'swc-loader.mjs');

function createOptions(): ProjectOptions {
  return {
    name: 'parity-app',
    directory: './parity-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
  };
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => rejectPort(new Error('Failed to allocate an ephemeral port')));
        return;
      }
      const port = address.port;
      server.close((err) => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

async function waitForHealth(port: number, timeoutMs: number): Promise<{ status: string } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
    if (res !== null) {
      const body = (await res.json().catch(() => null)) as { status: string } | null;
      if (body?.status) return body;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

describe('cross-runtime parity: functional /health response (task 4.4)', () => {
  let projectDir: string;

  afterEach(() => {
    if (projectDir) rmSync(projectDir, { recursive: true, force: true });
  });

  it(
    'Node: generated functional project boots and /health responds with status ok',
    async () => {
      seedAllPackageVersions('^0.0.0');
      projectDir = mkdtempSync(join(tmpdir(), 'nextrush-parity-node-'));
      const files = generateProject(createOptions());
      writeFiles(projectDir, files);
      symlinkSync(FIXTURE_NODE_MODULES, join(projectDir, 'node_modules'), 'dir');

      const port = await getFreePort();
      const child = spawn(
        process.execPath,
        ['--import', SWC_LOADER, join(projectDir, 'src', 'index.ts')],
        { cwd: projectDir, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let stderrOutput = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderrOutput += chunk.toString();
      });

      try {
        const body = await waitForHealth(port, 10000);
        expect(body?.status, `stderr: ${stderrOutput}`).toBe('ok');
      } finally {
        child.kill('SIGTERM');
      }
    },
    15000
  );
});
