import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const REPO_ROOT = resolve(__dirname, '../../../..');
const DEV_BIN = resolve(REPO_ROOT, 'packages/dev/bin/nextrush.js');
const FIXTURE_DIR = resolve(REPO_ROOT, 'examples/dev-cli-fixture');

const STARTUP_TIMEOUT_MS = 15_000;
const FIXTURE_PORT = '58080';

const STARTUP_BANNER_MARKER = 'NextRush Dev Server';
const MODULE_NOT_FOUND_MARKER = 'ERR_MODULE_NOT_FOUND';

let child: ChildProcess | undefined;

afterEach(() => {
  if (child && !child.killed) {
    child.kill('SIGTERM');
  }
  child = undefined;
});

describe('nextrush dev — real built CLI against dev-cli-fixture', () => {
  it('starts the dev server without ERR_MODULE_NOT_FOUND', async () => {
    expect(existsSync(DEV_BIN)).toBe(true);
    expect(existsSync(FIXTURE_DIR)).toBe(true);

    const { sawBanner, sawModuleNotFound, exitedEarly } = await runDevAndObserve();

    expect(exitedEarly).toBe(false);
    expect(sawModuleNotFound).toBe(false);
    expect(sawBanner).toBe(true);
  }, STARTUP_TIMEOUT_MS + 5_000);
});

interface DevObservation {
  sawBanner: boolean;
  sawModuleNotFound: boolean;
  exitedEarly: boolean;
}

function runDevAndObserve(): Promise<DevObservation> {
  return new Promise((promiseResolve, promiseReject) => {
    let sawBanner = false;
    let sawModuleNotFound = false;
    let exitedEarly = false;
    let settled = false;

    const finish = (observation: DevObservation) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      promiseResolve(observation);
    };

    child = spawn(
      process.execPath,
      [DEV_BIN, 'dev', '--port', FIXTURE_PORT],
      {
        cwd: FIXTURE_DIR,
        env: { ...process.env, PORT: FIXTURE_PORT, NODE_ENV: 'development' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    const spawnedChild = child;

    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');

      if (text.includes(MODULE_NOT_FOUND_MARKER)) {
        sawModuleNotFound = true;
        finish({ sawBanner, sawModuleNotFound, exitedEarly });
      }

      if (text.includes(STARTUP_BANNER_MARKER)) {
        sawBanner = true;
        setTimeout(() => {
          finish({ sawBanner, sawModuleNotFound, exitedEarly });
        }, 1_000);
      }
    };

    spawnedChild.stdout?.on('data', onOutput);
    spawnedChild.stderr?.on('data', onOutput);

    spawnedChild.on('exit', (code) => {
      if (!settled) {
        exitedEarly = true;
        finish({ sawBanner, sawModuleNotFound, exitedEarly });
      } else if (code !== null && code !== 0 && !sawModuleNotFound) {
      }
    });

    spawnedChild.on('error', (err) => {
      promiseReject(err);
    });

    const timer = setTimeout(() => {
      finish({ sawBanner, sawModuleNotFound, exitedEarly });
    }, STARTUP_TIMEOUT_MS);
  });
}
