import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const REPO_ROOT = resolve(__dirname, '../../../..');
const DEV_BIN = resolve(REPO_ROOT, 'packages/dev/bin/nextrush.js');
const FIXTURE_DIR = resolve(REPO_ROOT, 'examples/dev-cli-fixture');
const FIXTURE_DIST_DIR = resolve(FIXTURE_DIR, 'dist');

const OUTPUT_JS = resolve(FIXTURE_DIST_DIR, 'index.js');
const OUTPUT_JS_MAP = resolve(FIXTURE_DIST_DIR, 'index.js.map');
const OUTPUT_DTS = resolve(FIXTURE_DIST_DIR, 'index.d.ts');
const WRONG_OUTPUT_TS = resolve(FIXTURE_DIST_DIR, 'index.ts');

const BUILD_TIMEOUT_MS = 30_000;

function runNextrushBuild(): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((promiseResolve, promiseReject) => {
    const child = spawn(process.execPath, [DEV_BIN, 'build'], {
      cwd: FIXTURE_DIR,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      promiseReject(err);
    });
    child.on('exit', (code) => {
      promiseResolve({ code, stdout, stderr });
    });
  });
}

describe('nextrush build — real built CLI against dev-cli-fixture', () => {
  beforeEach(() => {
    expect(existsSync(DEV_BIN)).toBe(true);
    expect(existsSync(FIXTURE_DIR)).toBe(true);
    rmSync(FIXTURE_DIST_DIR, { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(FIXTURE_DIST_DIR, { recursive: true, force: true });
  });

  it(
    'produces JS output, a sourcemap, and correctly-mapped extensions',
    async () => {
      const { code, stderr } = await runNextrushBuild();

      expect(code, `build exited non-zero; stderr:\n${stderr}`).toBe(0);

      expect(existsSync(OUTPUT_JS)).toBe(true);
      const jsContent = readFileSync(OUTPUT_JS, 'utf8');
      expect(jsContent.length).toBeGreaterThan(0);

      expect(existsSync(WRONG_OUTPUT_TS)).toBe(false);

      expect(existsSync(OUTPUT_JS_MAP)).toBe(true);
      const mapContent = readFileSync(OUTPUT_JS_MAP, 'utf8');
      expect(mapContent.length).toBeGreaterThan(0);
      const parsedMap = JSON.parse(mapContent) as { version?: unknown; sources?: unknown };
      expect(parsedMap.version).toBe(3);
      expect(Array.isArray(parsedMap.sources)).toBe(true);
    },
    BUILD_TIMEOUT_MS
  );

  it(
    'generates a .d.ts file containing the fixture exported type signature',
    async () => {
      const { code, stderr } = await runNextrushBuild();

      expect(code, `build exited non-zero; stderr:\n${stderr}`).toBe(0);

      expect(existsSync(OUTPUT_DTS)).toBe(true);
      const dtsContent = readFileSync(OUTPUT_DTS, 'utf8');
      expect(dtsContent.length).toBeGreaterThan(0);

      expect(dtsContent).toContain('HealthStatus');
      expect(dtsContent).toContain('describeHealth');
      expect(dtsContent).toMatch(/ok\s*:\s*boolean/);
    },
    BUILD_TIMEOUT_MS
  );
});
