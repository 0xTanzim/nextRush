import { afterEach, describe, expect, it, vi } from 'vitest';

describe('runDevCliLauncher — delegation (toolkit installed)', () => {
  it('invokes @nextrush/dev cli with the passed argv and returns 0 when cli returns', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const cli = vi.fn();
    const argv = ['dev', '--port', '4000'];

    const code = await runDevCliLauncher(argv, {
      importDevCli: () => Promise.resolve({ cli }),
    });

    expect(cli).toHaveBeenCalledOnce();
    expect(cli).toHaveBeenCalledWith(argv);
    expect(code).toBe(0);
  });
});

describe('runDevCliLauncher — completion-aware delegation (issue #40)', () => {
  it('does not resolve until the delegated cli has finished its async work', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    let asyncWorkDone = false;
    const cli = vi.fn(
      () =>
        new Promise<number | undefined>((resolve) => {
          setTimeout(() => {
            asyncWorkDone = true;
            resolve(undefined);
          }, 10);
        })
    );

    await runDevCliLauncher(['build'], {
      importDevCli: () => Promise.resolve({ cli }),
    });

    expect(cli).toHaveBeenCalledOnce();
    expect(asyncWorkDone).toBe(true);
  });

  it('surfaces a rejection from the delegated cli instead of returning 0', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const cli = vi.fn(() => Promise.reject(new Error('cli blew up')));

    await expect(
      runDevCliLauncher(['build'], {
        importDevCli: () => Promise.resolve({ cli }),
      })
    ).rejects.toThrow('cli blew up');
  });
});

describe('runDevCliLauncher — actionable message (toolkit absent)', () => {
  function missingError(): NodeJS.ErrnoException {
    const err: NodeJS.ErrnoException = new Error(
      "Cannot find package '@nextrush/dev' imported from /app/node_modules/.bin/nextrush"
    );
    err.code = 'ERR_MODULE_NOT_FOUND';
    return err;
  }

  it('prints a message naming the package, an install command, and a toolkit description, then returns non-zero', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const messages: string[] = [];

    const code = await runDevCliLauncher(['dev', '--port', '4000'], {
      importDevCli: () => Promise.reject(missingError()),
      detectPackageManager: () => 'pnpm',
      writeError: (m) => messages.push(m),
    });

    const output = messages.join('\n');
    expect(code).not.toBe(0);
    expect(output).toContain('@nextrush/dev');
    expect(output).toMatch(/development toolkit/i);
    expect(output).toContain('pnpm add -D @nextrush/dev');
    expect(output).toMatch(/dev server|build|generat/i);
    expect(output).toContain('pnpm nextrush dev --port 4000');
  });
});

describe('runDevCliLauncher — resolves relative to the consuming app, not this package', () => {
  it('resolves @nextrush/dev from the caller-provided base directory where it IS installed, even though `nextrush` itself never depends on it', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const fixtureDir = new URL('../../../../examples/dev-cli-fixture/', import.meta.url).pathname;

    const code = await runDevCliLauncher(['--help'], { baseDir: fixtureDir });

    expect(code).toBe(0);
  });

  it('reports "not installed" when resolving from a directory that genuinely lacks @nextrush/dev', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const messages: string[] = [];
    const errorsPackageDir = new URL('../../../errors/', import.meta.url).pathname;

    const code = await runDevCliLauncher(['build'], {
      baseDir: errorsPackageDir,
      writeError: (m) => messages.push(m),
    });

    expect(code).toBe(1);
    expect(messages.join('\n')).toContain('@nextrush/dev');
  });
});

describe('buildMissingToolkitMessage — package-manager-aware install command (design D4)', () => {
  it.each([
    ['pnpm', 'pnpm add -D @nextrush/dev'],
    ['yarn', 'yarn add -D @nextrush/dev'],
    ['bun', 'bun add -d @nextrush/dev'],
    ['npm', 'npm install -D @nextrush/dev'],
  ] as const)('uses the %s install command', async (pm, expected) => {
    const { buildMissingToolkitMessage } = await import('../dev-cli-launcher.js');
    expect(buildMissingToolkitMessage(pm)).toContain(expected);
  });

  it('falls back to package-manager-agnostic phrasing when detection is inconclusive', async () => {
    const { buildMissingToolkitMessage } = await import('../dev-cli-launcher.js');
    const message = buildMissingToolkitMessage(null);

    expect(message).toContain('@nextrush/dev');
    expect(message).toMatch(/dev dependency/i);
  });
});

describe('runDevCliLauncher — unrelated error passthrough', () => {
  it('rethrows an unrelated resolution/execution error unchanged and never prints the missing-package message', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const messages: string[] = [];
    const unrelated = new Error('a totally unrelated failure');

    await expect(
      runDevCliLauncher(['dev'], {
        importDevCli: () => Promise.reject(unrelated),
        writeError: (m) => messages.push(m),
      })
    ).rejects.toThrow('a totally unrelated failure');

    expect(messages).toEqual([]);
  });

  it('does not mistake a missing transitive dependency of @nextrush/dev for a missing toolkit', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const messages: string[] = [];
    const transitive: NodeJS.ErrnoException = new Error(
      "Cannot find package '@swc/core' imported from /app/node_modules/@nextrush/dev/dist/cli.js"
    );
    transitive.code = 'ERR_MODULE_NOT_FOUND';

    await expect(
      runDevCliLauncher(['dev'], {
        importDevCli: () => Promise.reject(transitive),
        writeError: (m) => messages.push(m),
      })
    ).rejects.toThrow('@swc/core');

    expect(messages).toEqual([]);
  });
});

describe('dev-cli-launcher — no side effect at import time (never runs at install)', () => {
  it('importing the module performs no console output and no resolution attempt', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const mod = await import('../dev-cli-launcher.js');

    expect(typeof mod.runDevCliLauncher).toBe('function');
    expect(errorSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(stderrSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
    logSpy.mockRestore();
    stderrSpy.mockRestore();
  });
});

describe('runDevCliLauncher — default (non-injected) seams', () => {
  const ORIGINAL_UA = process.env.npm_config_user_agent;

  afterEach(() => {
    if (ORIGINAL_UA === undefined) {
      delete process.env.npm_config_user_agent;
    } else {
      process.env.npm_config_user_agent = ORIGINAL_UA;
    }
  });

  function missingError(): NodeJS.ErrnoException {
    const err: NodeJS.ErrnoException = new Error("Cannot find package '@nextrush/dev' imported from x");
    err.code = 'ERR_MODULE_NOT_FOUND';
    return err;
  }

  it('detects the package manager from npm_config_user_agent and writes to stderr by default', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    process.env.npm_config_user_agent = 'pnpm/8.15.0 npm/? node/v22.0.0 linux x64';
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const code = await runDevCliLauncher(['dev'], { importDevCli: () => Promise.reject(missingError()) });

    expect(code).toBe(1);
    const written = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(written).toContain('pnpm add -D @nextrush/dev');
    stderrSpy.mockRestore();
  });

  it('falls back to agnostic phrasing when npm_config_user_agent is absent', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    delete process.env.npm_config_user_agent;
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const code = await runDevCliLauncher(['dev'], { importDevCli: () => Promise.reject(missingError()) });

    expect(code).toBe(1);
    const written = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(written).toMatch(/dev dependency/i);
    stderrSpy.mockRestore();
  });

  it('resolves @nextrush/dev via the real default importer (absent here → actionable message)', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const code = await runDevCliLauncher(['dev']);

    expect(code).toBe(1);
    const written = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(written).toContain('@nextrush/dev');
    stderrSpy.mockRestore();
  });

  it('propagates non-zero process.exitCode set by @nextrush/dev cli()', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const prev = process.exitCode;
    try {
      process.exitCode = undefined;
      const code = await runDevCliLauncher(['tree', 'missing.ts'], {
        importDevCli: () =>
          Promise.resolve({
            cli: () => {
              process.exitCode = 1;
              return Promise.resolve(undefined);
            },
          }),
      });
      expect(code).toBe(1);
    } finally {
      process.exitCode = prev;
    }
  });

  it('propagates explicit numeric exit code returned by @nextrush/dev cli()', async () => {
    const { runDevCliLauncher } = await import('../dev-cli-launcher.js');
    const code = await runDevCliLauncher(['check'], {
      importDevCli: () =>
        Promise.resolve({
          cli: () => Promise.resolve(2),
        }),
    });
    expect(code).toBe(2);
  });
});
