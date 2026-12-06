import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');
const DEV_BIN = resolve(REPO_ROOT, 'packages/dev/bin/nextrush.js');
const FIXTURE_DIR = resolve(REPO_ROOT, 'examples/dev-cli-fixture');
const OUT_DIR = 'dist-deno-regression-2-3';
const OUTPUT_JS = resolve(FIXTURE_DIR, OUT_DIR, 'index.js');
const BUILD_TIMEOUT_MS = 30_000;

const hasDeno = spawnSync('deno', ['--version'], { stdio: 'ignore' }).status === 0;

describe.skipIf(!hasDeno)('nextrush build (Deno) — non-empty mapped output (task 2.3, F-01)', () => {
  beforeEach(() => {
    rmSync(resolve(FIXTURE_DIR, OUT_DIR), { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(resolve(FIXTURE_DIR, OUT_DIR), { recursive: true, force: true });
  });

  it(
    'produces a non-zero-length, correctly-mapped .js output under real Deno',
    () => {
      const result = spawnSync(
        'deno',
        ['run', '-A', DEV_BIN, 'build', '--outDir', OUT_DIR, '--no-dts'],
        { cwd: FIXTURE_DIR, encoding: 'utf-8', timeout: BUILD_TIMEOUT_MS }
      );

      expect(result.status, `Deno build failed; stderr:\n${result.stderr}`).toBe(0);
      expect(existsSync(OUTPUT_JS)).toBe(true);

      const content = readFileSync(OUTPUT_JS, 'utf-8');
      expect(content.length).toBeGreaterThan(0);
      expect(content).toContain('createApp');
    },
    BUILD_TIMEOUT_MS + 5_000
  );

  it(
    'never emits .d.ts or .js for test/spec files (declaration pass matches SWC exclusion)',
    () => {
      const projectDir = join(
        tmpdir(),
        `nextrush-deno-leak-${String(Date.now())}-${String(Math.random()).slice(2)}`
      );
      mkdirSync(join(projectDir, 'src', 'routes', '__tests__'), { recursive: true });
      writeFileSync(
        join(projectDir, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { strict: true, target: 'es2022' } })
      );
      writeFileSync(
        join(projectDir, 'src', 'index.ts'),
        'export const createApp = () => "app";\n'
      );
      writeFileSync(
        join(projectDir, 'src', 'routes', '__tests__', 'health-status.test.ts'),
        'export const suite = () => "test";\n'
      );

      try {
        const result = spawnSync(
          'deno',
          ['run', '-A', DEV_BIN, 'build', '--outDir', 'dist'],
          { cwd: projectDir, encoding: 'utf-8', timeout: BUILD_TIMEOUT_MS }
        );

        expect(result.status, `Deno build failed; stderr:\n${result.stderr}`).toBe(0);
        expect(existsSync(join(projectDir, 'dist', 'routes', '__tests__', 'health-status.test.d.ts'))).toBe(false);
        expect(existsSync(join(projectDir, 'dist', 'routes', '__tests__', 'health-status.test.js'))).toBe(false);
        expect(existsSync(join(projectDir, 'dist', 'index.d.ts'))).toBe(true);
      } finally {
        rmSync(projectDir, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS + 5_000
  );
});
