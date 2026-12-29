import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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
const PACKAGE_ROOT = resolve(__dirname, '../..');
const BIN = join(PACKAGE_ROOT, 'bin', 'create-nextrush.js');
const WORKSPACE_ROOT = resolve(__dirname, '../../../../');
const FIXTURE_NODE_MODULES = join(WORKSPACE_ROOT, 'examples', 'dev-cli-fixture', 'node_modules');
const CREATE_NEXTRUSH_NODE_MODULES = join(WORKSPACE_ROOT, 'packages', 'create-nextrush', 'node_modules');

function linkCombinedNodeModules(targetNodeModules: string): void {
  mkdirSync(targetNodeModules, { recursive: true });
  for (const source of [FIXTURE_NODE_MODULES, CREATE_NEXTRUSH_NODE_MODULES]) {
    for (const entry of readdirSync(source)) {
      const linkPath = join(targetNodeModules, entry);
      try {
        symlinkSync(join(source, entry), linkPath, 'dir');
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    }
  }
}

function createOptions(overrides: Partial<ProjectOptions> = {}): ProjectOptions {
  return {
    name: 'secure-app',
    directory: './secure-app',
    style: 'functional',
    runtime: 'node',
    middleware: 'minimal',
    packageManager: 'npm',
    git: false,
    install: false,
    example: 'secure-api',
    ...overrides,
  };
}

describe('secure-api example template uses NextRush Context.get and serves requests', () => {
  let tempDir: string | undefined;

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('never calls Web Headers ctx.headers.get in generated secure.routes.ts', () => {
    seedAllPackageVersions('^0.0.0');
    const files = generateProject(createOptions());
    const secureRoute = files.get('src/routes/secure.routes.ts');
    expect(secureRoute).toBeDefined();
    expect(secureRoute).not.toContain('ctx.headers.get');
    expect(secureRoute).not.toContain('headers: Headers');
    expect(secureRoute).toContain("ctx.get('authorization')");
  });

  it(
    'executes generated secureRouter against real app.fetch requests for 401 and 200 paths',
    () => {
      seedAllPackageVersions('^0.0.0');
      tempDir = mkdtempSync(join(tmpdir(), 'nextrush-secure-api-'));
      const files = generateProject(createOptions());
      writeFiles(tempDir, files);
      linkCombinedNodeModules(join(tempDir, 'node_modules'));

      writeFileSync(
        join(tempDir, 'src/routes/__tests__/secure-api-real-fetch.test.ts'),
        `import { describe, expect, it } from 'vitest';
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';
import { secureRouter } from '../secure.routes.js';

describe('secureRouter real fetch', () => {
  it('returns 401 without Authorization header, 401 for non-Bearer, and 200 for Bearer token', async () => {
    const app = createApp();
    app.route('/secure', secureRouter);
    await app.ready();
    const fetch = toFetchHandler(app);
    try {
      const missing = await fetch(new Request('http://localhost/secure'));
      expect(missing.status).toBe(401);
      expect(await missing.json()).toMatchObject({
        schema: 'nextrush.error.v1',
        code: 'UNAUTHORIZED',
        status: 401,
      });

      const basic = await fetch(
        new Request('http://localhost/secure', { headers: { authorization: 'Basic dXNlcjpwYXNz' } })
      );
      expect(basic.status).toBe(401);

      const ok = await fetch(
        new Request('http://localhost/secure', { headers: { authorization: 'Bearer demo-token' } })
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        ok: true,
        message: 'Secure endpoint reached.',
      });
    } finally {
      await app.close();
    }
  });
});
`,
        'utf-8'
      );

      const output = execFileSync(
        'npx',
        ['vitest', 'run', 'src/routes/__tests__/secure-api-real-fetch.test.ts', 'src/routes/__tests__/secure.routes.test.ts'],
        {
          cwd: tempDir,
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      ).toString();

      expect(output).toMatch(/passed/i);
    },
    60000
  );
});

describe('create-nextrush --json runs requested post-scaffold steps while keeping stdout pure JSON', () => {
  let tempDir: string | undefined;

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('initializes git with an initial commit when --json and --git are combined', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'create-nextrush-json-git-'));
    const result = spawnSync(
      process.execPath,
      [
        BIN,
        'json-git-app',
        '--yes',
        '--json',
        '--offline',
        '--style',
        'functional',
        '--runtime',
        'node',
        '--middleware',
        'minimal',
        '--pm',
        'npm',
        '--git',
        '--no-install',
      ],
      {
        cwd: tempDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test Author',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test Author',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      }
    );

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    const parsed = JSON.parse(result.stdout) as { ok: boolean; dryRun: boolean; project: { git: boolean } };
    expect(parsed.ok).toBe(true);
    expect(parsed.dryRun).toBe(false);
    expect(parsed.project.git).toBe(true);

    const projectDir = join(tempDir, 'json-git-app');
    expect(existsSync(join(projectDir, '.git'))).toBe(true);
    const log = execFileSync('git', ['log', '--oneline'], { cwd: projectDir, encoding: 'utf8' }).trim();
    expect(log).toContain('chore: initial commit from create-nextrush');
  });

  it('runs dependency install when --json and --install are combined without polluting stdout', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'create-nextrush-json-install-'));
    const fakeBin = join(tempDir, 'fake-bin');
    mkdirSync(fakeBin, { recursive: true });
    const markerFile = join(tempDir, 'npm-install-ran.txt');
    const fakeNpm = join(fakeBin, 'npm');
    writeFileSync(
      fakeNpm,
      `#!/bin/sh
if [ "$1" = "config" ]; then
  echo "undefined"
  exit 0
fi
if [ "$1" = "install" ]; then
  echo "NOISY_STDOUT_FROM_NPM"
  echo "installed" > "${markerFile}"
  exit 0
fi
exit 0
`,
      'utf-8'
    );
    chmodSync(fakeNpm, 0o755);

    const result = spawnSync(
      process.execPath,
      [
        BIN,
        'json-install-app',
        '--yes',
        '--json',
        '--offline',
        '--style',
        'functional',
        '--runtime',
        'node',
        '--middleware',
        'minimal',
        '--pm',
        'npm',
        '--no-git',
        '--install',
        '--skip-runtime-check',
      ],
      {
        cwd: tempDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
        },
      }
    );

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toContain('NOISY_STDOUT_FROM_NPM');
    const parsed = JSON.parse(result.stdout) as { ok: boolean; project: { install: boolean } };
    expect(parsed.ok).toBe(true);
    expect(parsed.project.install).toBe(true);
    expect(existsSync(markerFile)).toBe(true);
  });
});
