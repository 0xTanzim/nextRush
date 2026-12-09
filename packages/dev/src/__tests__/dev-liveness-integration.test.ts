import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { dev } from '../commands/dev.js';
import * as runtime from '../runtime/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = resolve(__dirname, '../../../../examples/dev-cli-fixture');

describe('dev() — missing entry file (in-process)', () => {
  it('reports "Entry file not found" and calls exitProcess(1), never spawning a child', async () => {
    vi.spyOn(runtime, 'getCwd').mockReturnValue(FIXTURE_DIR);
    const errorLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
      errorLines.push(String(message));
    });
    const exitSpy = vi.spyOn(runtime, 'exitProcess').mockImplementation(() => {
      throw new Error('exit');
    });

    await expect(
      dev('./does-not-exist.ts', { clearScreen: false })
    ).rejects.toThrow('exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorLines.some((l) => l.includes('Entry file not found'))).toBe(true);

    vi.restoreAllMocks();
  });
});

describe('dev() — missing entry file (out-of-process, real dist build)', () => {
  it(
    'exits non-zero and reports an actionable error for a missing entry file',
    () => {
      const devModuleUrl = pathToFileURL(resolve(__dirname, '../../dist/commands/dev.js'))
        .href;
      const result = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import { dev } from ${JSON.stringify(devModuleUrl)}; await dev('./does-not-exist.ts', { clearScreen: false });`,
        ],
        { cwd: resolve(__dirname, '../../../../examples/dev-cli-fixture'), encoding: 'utf-8' }
      );

      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/Entry file not found/);
    },
    15_000
  );
});
