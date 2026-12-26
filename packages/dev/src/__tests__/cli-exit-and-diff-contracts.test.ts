import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cli } from '../cli.js';
import { runAxCommand } from '../commands/ax-commands.js';
import { runConsolidateImports } from '../commands/codemod.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nr-w86-cli-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Wave 8.6 CLI contracts', () => {
  it('reports the invoked nextrush package version for --version and --help', async () => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg: unknown) => {
      out.push(String(msg));
    });

    const code = await cli(['--version'], { packageVersion: '4.4.0' });
    expect(code).toBe(0);
    expect(out.join('\n')).toContain('nextrush v4.4.0');
    expect(out.join('\n')).toContain('@nextrush/dev');

    out.length = 0;
    await cli(['--help'], { packageVersion: '4.4.0' });
    expect(out.join('\n')).toContain('v4.4.0');
  });

  it('emits structured nextrush.cli.v1 error and exit code 1 for unknown commands', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });

    const code = await cli(['totally-unknown-cmd']);
    expect(code).toBe(1);
    expect(process.exitCode).toBe(1);
    expect(stderr.join('')).toBe('');

    const parsed = JSON.parse(stdout.join('')) as {
      schema: string;
      ok: boolean;
      command: string;
      error: { schema: string; code: string; status: number; fix?: string };
    };
    expect(parsed).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      command: 'totally-unknown-cmd',
      error: {
        schema: 'nextrush.error.v1',
        code: 'CLI_UNKNOWN_COMMAND',
        status: 400,
      },
    });
    expect(parsed.error.fix).toContain('--help');
  });

  it('emits human-readable stderr with exit code 1 for unknown command with --plain', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });

    const code = await cli(['bogus-cmd', '--plain']);
    expect(code).toBe(1);
    expect(stdout.join('')).toBe('');
    expect(stderr.join('')).toContain('CLI_UNKNOWN_COMMAND');
    expect(stderr.join('')).toContain('bogus-cmd');
  });

  it('compares two snapshot JSON files semantically via nextrush diff <before.json> <after.json>', async () => {
    const dir = makeTempDir();
    const beforePath = join(dir, 'before.json');
    const afterPath = join(dir, 'after.json');

    const beforeSnap = {
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'snapshot',
      data: {
        schema: 'nextrush.snapshot.v1',
        model: {
          schema: 'nextrush.model.v1',
          hash: 'hash-before',
          routes: [
            { method: 'GET', path: '/health', handler: 'healthCheck', mountPrefix: '', provenance: 'declared', middleware: ['logger'] },
            { method: 'GET', path: '/users/:id', handler: 'getUser', mountPrefix: '/api', provenance: 'declared', middleware: [] },
          ],
          mounts: [{ prefix: '/api', target: 'router', provenance: 'declared' }],
          middleware: [
            { name: 'errorHandler', scope: 'global', order: 0 },
            { name: 'logger', scope: 'global', order: 1 },
          ],
          di: {
            modules: [{ name: 'AppModule' }],
            providers: [{ token: 'UserService', scope: 'singleton' }],
            controllers: [{ name: 'UserController' }],
          },
        },
        doctor: {
          status: 'healthy',
          checks: [],
        },
      },
    };

    const afterSnap = {
      schema: 'nextrush.snapshot.v1',
      model: {
        schema: 'nextrush.model.v1',
        hash: 'hash-after',
        routes: [
          { method: 'GET', path: '/health', handler: 'healthCheckV2', mountPrefix: '', provenance: 'declared', middleware: ['logger'] },
          { method: 'POST', path: '/orders', handler: 'createOrder', mountPrefix: '/api', provenance: 'declared', middleware: ['auth'] },
        ],
        mounts: [
          { prefix: '/api', target: 'router', provenance: 'declared' },
          { prefix: '/admin', target: 'router', provenance: 'declared' },
        ],
        middleware: [
          { name: 'logger', scope: 'global', order: 0 },
          { name: 'errorHandler', scope: 'global', order: 1 },
        ],
        di: {
          modules: [{ name: 'AppModule' }, { name: 'OrderModule' }],
          providers: [{ token: 'OrderService', scope: 'request' }],
          controllers: [{ name: 'UserController' }],
        },
      },
      doctor: {
        status: 'degraded',
        checks: [{ code: 'ERROR_HANDLER_AFTER_ROUTES', severity: 'warning', message: 'errorHandler after routes' }],
      },
    };

    writeFileSync(beforePath, JSON.stringify(beforeSnap), 'utf8');
    writeFileSync(afterPath, JSON.stringify(afterSnap), 'utf8');

    const res = await runAxCommand('diff', [beforePath, afterPath], dir);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.text) as {
      ok: boolean;
      data: {
        schema: string;
        mode: string;
        changed: boolean;
        routes: { added: string[]; removed: string[]; changed: { route: string; changes: string[] }[] };
        mounts: { added: string[]; removed: string[] };
        middleware: { added: string[]; removed: string[]; reordered: boolean };
        di: { modulesAdded: string[]; providersAdded: string[]; providersRemoved: string[] };
        doctor: { checksAdded: string[]; checksRemoved: string[] };
      };
    };

    expect(parsed.ok).toBe(true);
    expect(parsed.data.schema).toBe('nextrush.diff.v1');
    expect(parsed.data.mode).toBe('snapshot');
    expect(parsed.data.changed).toBe(true);
    expect(parsed.data.routes.added).toEqual(['POST /orders']);
    expect(parsed.data.routes.removed).toEqual(['GET /users/:id']);
    expect(parsed.data.routes.changed).toEqual([{ route: 'GET /health', changes: ['handler'] }]);
    expect(parsed.data.mounts.added).toEqual(['/admin']);
    expect(parsed.data.mounts.removed).toEqual([]);
    expect(parsed.data.middleware.reordered).toBe(true);
    expect(parsed.data.di.modulesAdded).toEqual(['OrderModule']);
    expect(parsed.data.di.providersAdded).toEqual(['OrderService']);
    expect(parsed.data.di.providersRemoved).toEqual(['UserService']);
    expect(parsed.data.doctor.checksAdded).toEqual(['ERROR_HANDLER_AFTER_ROUTES']);

    const same = await runAxCommand('diff', [beforePath, beforePath], dir);
    expect(same.exitCode).toBe(0);
    expect((JSON.parse(same.text) as { data: { changed: boolean } }).data.changed).toBe(false);
  });

  it('rejects missing or malformed snapshot JSON files with structured errors and exit code 1', async () => {
    const dir = makeTempDir();
    const badPath = join(dir, 'bad.json');
    const missingPath = join(dir, 'missing.json');
    writeFileSync(badPath, '{not json', 'utf8');

    const missing = await runAxCommand('diff', [missingPath, badPath], dir);
    expect(missing.exitCode).toBe(1);
    expect(JSON.parse(missing.text)).toMatchObject({
      ok: false,
      error: { schema: 'nextrush.error.v1', code: 'NR_SNAPSHOT_NOT_FOUND', status: 404 },
    });

    const malformed = await runAxCommand('diff', [badPath, badPath], dir);
    expect(malformed.exitCode).toBe(1);
    expect(JSON.parse(malformed.text)).toMatchObject({
      ok: false,
      error: { schema: 'nextrush.error.v1', code: 'NR_SNAPSHOT_INVALID', status: 422 },
    });
  });

  it('handles absolute file patterns in codemod consolidate-imports without duplicating cwd', async () => {
    const dir = makeTempDir();
    const target = join(dir, 'sample.ts');
    writeFileSync(target, "import { Controller } from '@nextrush/controllers';\nexport const C = Controller;\n", 'utf8');

    const result = await runConsolidateImports(target, { dryRun: true }, dir);
    expect(result.changed).toBe(1);
    expect(result.files).toEqual([target]);
  });
});
