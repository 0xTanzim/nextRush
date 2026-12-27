import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getActiveAxCapture } from '../../app-entry/load-app-entry.js';
import { runAppAxCommand } from '../app-ax.js';

const TEST_SERVE = Symbol.for('nextrush.test.serve');

const SERVE_PRELUDE = `
const serve = globalThis[Symbol.for('nextrush.test.serve')];
`;

const FUNCTIONAL_APP = `import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
${SERVE_PRELUDE}
const router = createRouter();
router.route('GET', '/health', (ctx) => ctx.json({ ok: true }));
router.route('GET', '/users/:id', (ctx) => ctx.json({ id: ctx.params.id }));
export const app = createApp();
app.route('/', router);
await serve(app, { port: 8080 });
`;

describe('app-level AX projections', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nr-app-ax-'));
    mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
    symlinkSync(resolve(process.cwd(), '../core'), join(dir, 'node_modules', '@nextrush', 'core'));
    symlinkSync(resolve(process.cwd(), '../router'), join(dir, 'node_modules', '@nextrush', 'router'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }));
    (globalThis as Record<symbol, unknown>)[TEST_SERVE] = async (
      app: unknown,
      options: { port: number },
    ) => {
      const capture = getActiveAxCapture();
      if (typeof capture === 'function') return capture(app);
      throw new Error(`REAL_LISTEN_REACHED on port ${String(options.port)}`);
    };
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, TEST_SERVE);
    rmSync(dir, { recursive: true, force: true });
  });

  function entry(source: string = FUNCTIONAL_APP, name = 'index.mjs'): string {
    const file = join(dir, name);
    writeFileSync(file, source);
    return file;
  }

  it('projects tree from a functional app whose top-level serve() would bind a port', async () => {
    const result = await runAppAxCommand('tree', [entry()], dir);

    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.text) as { ok: boolean; command: string; data: { routes: { method: string; path: string }[] } };
    expect(parsed).toMatchObject({ schema: 'nextrush.cli.v1', ok: true, command: 'tree' });
    expect(parsed.data.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', path: '/health' }),
        expect.objectContaining({ method: 'GET', path: '/users/:id' }),
      ]),
    );
  });

  it('projects only the route list for routes', async () => {
    const result = await runAppAxCommand('routes', [entry()], dir);

    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.text) as { command: string; data: { routes: unknown[] } };
    expect(parsed.command).toBe('routes');
    expect(parsed.data.routes.length).toBeGreaterThanOrEqual(2);
  });

  it('explains a matching request with MATCHED and a non-matching one with NO_ROUTE', async () => {
    const hit = await runAppAxCommand('explain', [entry(), '--method', 'GET', '--path', '/users/42'], dir);
    expect(hit.exitCode).toBe(0);
    expect(JSON.parse(hit.text)).toMatchObject({
      ok: true,
      data: { schema: 'nextrush.explain.v1', matched: true, reason: 'MATCHED' },
    });

    const miss = await runAppAxCommand('explain', [entry(), '--method', 'GET', '--path', '/nope'], dir);
    expect(miss.exitCode).toBe(0);
    expect(JSON.parse(miss.text)).toMatchObject({
      ok: true,
      data: { matched: false, reason: 'NO_ROUTE' },
    });
  });

  it('accepts a positional "METHOD /path" form for explain', async () => {
    const result = await runAppAxCommand('explain', [entry(), 'GET /health'], dir);
    expect(JSON.parse(result.text)).toMatchObject({ ok: true, data: { matched: true } });
  });

  it('fails with CLI_USAGE and exit 1 when explain has no method or path', async () => {
    const result = await runAppAxCommand('explain', [entry()], dir);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      ok: false,
      error: { schema: 'nextrush.error.v1', code: 'CLI_USAGE', status: 400 },
    });
  });

  it('projects middleware and context reports as successful envelopes', async () => {
    const mw = await runAppAxCommand('middleware', [entry()], dir);
    const ctx = await runAppAxCommand('context', [entry()], dir);

    expect(JSON.parse(mw.text)).toMatchObject({ ok: true, command: 'middleware' });
    expect(JSON.parse(ctx.text)).toMatchObject({ ok: true, command: 'context' });
    expect(mw.exitCode).toBe(0);
    expect(ctx.exitCode).toBe(0);
  });

  it('runs app doctor and exits 0 when no error-severity checks exist', async () => {
    const result = await runAppAxCommand('doctor', [entry()], dir);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.text)).toMatchObject({ ok: true, command: 'doctor' });
  });

  it('keeps user console.log output out of the JSON stream', async () => {
    const noisy = `console.log('import-time debug text');
${FUNCTIONAL_APP}`;
    const result = await runAppAxCommand('tree', [entry(noisy, 'noisy.mjs')], dir);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.text)).toMatchObject({ ok: true, command: 'tree' });
    expect(result.text).not.toContain('import-time debug text');
  });

  it('rejects an entry that exports no Application with NR_ENTRY_NOT_APPLICATION and exit 1', async () => {
    const plain = entry(`export const app = { notAnApp: true };\n`, 'plain.mjs');

    const result = await runAppAxCommand('tree', [plain], dir);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      ok: false,
      error: { code: 'NR_ENTRY_NOT_APPLICATION', status: 422 },
    });
  });

  it('reports a missing entry as NR_ENTRY_NOT_FOUND with exit 1 instead of throwing', async () => {
    const result = await runAppAxCommand('tree', [join(dir, 'missing.mjs')], dir);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      ok: false,
      error: { schema: 'nextrush.error.v1', code: 'NR_ENTRY_NOT_FOUND', status: 404 },
    });
  });

  it('reports an entry that throws during import as NR_ENTRY_LOAD_FAILED and keeps the process alive', async () => {
    const broken = entry(`throw new Error('entry exploded during import');\n`, 'broken.mjs');

    const result = await runAppAxCommand('tree', [broken], dir);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.text)).toMatchObject({
      ok: false,
      error: { code: 'NR_ENTRY_LOAD_FAILED', status: 500, message: 'entry exploded during import' },
    });
  });

  it('falls back to src/index.ts when no entry is given', async () => {
    const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs');
    mk(join(dir, 'src'), { recursive: true });
    wf(join(dir, 'src', 'index.ts'), FUNCTIONAL_APP);
    const result = await runAppAxCommand('routes', [], dir);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.text)).toMatchObject({ ok: true, command: 'routes' });
  });
});
