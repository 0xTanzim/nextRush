import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp, createRouter, errorHandler } from 'nextrush';
import {
  batch,
  buildApplicationModel,
  context,
  createReceipt,
  doctor,
  explain,
  snapshot,
  trace,
  tree,
  withOverrides,
} from 'nextrush/ax';
import { registerModuleAsync } from 'nextrush/class';
import { createSandboxApp } from '../app.js';
import { RootSandboxModule } from '../modules/root.module.js';

const SANDBOX_DIR = resolve(import.meta.dirname, '../..');
const DEV_BIN = resolve(SANDBOX_DIR, '../../packages/dev/bin/nextrush.js');

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => {
      done(false);
    });
  });
}

function runCli(args: readonly string[], cwd = SANDBOX_DIR): { readonly exitCode: number; readonly stdout: string; readonly stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [DEV_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      exitCode: e.status ?? 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

describe('ax-sandbox: AX engine accuracy & real CLI adversarial proofs', () => {
  it('models every functional nested mount, group, and class controller route with zero invented routes', async () => {
    const { app, registered } = await createSandboxApp();
    try {
      const model = buildApplicationModel(app);
      const routeKeys = model.routes.map((r) => `${r.method} ${r.path}`).sort();

      expect(routeKeys).toEqual([
        'GET /api/v1/admin/metrics',
        'GET /api/v1/boom',
        'GET /api/v1/events',
        'GET /api/v1/orders',
        'GET /api/v1/orders/:id',
        'GET /api/v1/stream/items',
        'GET /health',
        'POST /api/v1/admin/purge',
        'POST /api/v1/orders',
        'POST /api/v1/tasks',
      ]);

      expect(model.hashes.hashAlgorithm).toBe('sha256');
      expect(model.hashes.apiHash).toMatch(/^[0-9a-f]{64}$/);
      expect(model.hashes.topologyHash).toMatch(/^[0-9a-f]{64}$/);
      expect(model.hashes.securityHash).toMatch(/^[0-9a-f]{64}$/);
      expect(model.hashes.modelHash).toMatch(/^[0-9a-f]{64}$/);
      expect(model.hashes.semanticHash).toMatch(/^[0-9a-f]{64}$/);
      expect(model.hashes.planHash).toMatch(/^[0-9a-f]{64}$/);

      const explained = explain(app, 'GET', '/api/v1/orders/ord-1');
      expect(explained.matched).toBe(true);
      expect(explained.matchedRoute?.params).toEqual({ id: 'ord-1' });

      const ctxReport = context(app, { maxRoutes: 3 });
      expect(ctxReport.routes.length).toBeLessThanOrEqual(3);
      expect(ctxReport.omitted.length).toBeGreaterThan(0);
    } finally {
      await registered.shutdown();
    }
  });

  it('detects double-prefix mounts in explain() and misordered errorHandler in doctor()', () => {
    const app = createApp();
    const users = createRouter();
    users.get('/users/list', (ctx) => ctx.json({ ok: true }));
    app.route('/users', users);
    app.use(errorHandler());

    const exp = explain(app, 'GET', '/users/list');
    expect(exp.matched).toBe(false);
    expect(exp.reason).toBe('DOUBLE_PREFIX_SUSPECT');

    const doc = doctor(app);
    expect(doc.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(true);
  });

  it('executes real CLI bin against src/index.ts and src/legacy-entry.ts with zero port binding and JSON-clean stdout', async () => {
    const indexRoutes = runCli(['routes', 'src/index.ts']);
    expect(indexRoutes.exitCode).toBe(0);
    const parsedIndex = JSON.parse(indexRoutes.stdout) as { schema: string; ok: boolean; data: { routes: unknown[] } };
    expect(parsedIndex.schema).toBe('nextrush.cli.v1');
    expect(parsedIndex.ok).toBe(true);
    expect(parsedIndex.data.routes.length).toBe(10);
    expect(await isPortOpen(4100)).toBe(false);

    const legacyReq = runCli(['request', '/legacy-ping', '--trace', '--entry', 'src/legacy-entry.ts']);
    expect(legacyReq.exitCode).toBe(0);
    const lines = legacyReq.stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    const parsedLegacy = JSON.parse(lines[0]!) as {
      schema: string;
      ok: boolean;
      data: { status: number; body: { legacy: boolean }; logs: string[]; entryLogs: string[] };
    };
    expect(parsedLegacy.ok).toBe(true);
    expect(parsedLegacy.data.status).toBe(200);
    expect(parsedLegacy.data.body).toEqual({ legacy: true });
    expect(parsedLegacy.data.logs).toContain('legacy handler debug line');
    expect(parsedLegacy.data.entryLogs).toContain('legacy-entry stdout noise during import');
    expect(await isPortOpen(4101)).toBe(false);
  });

  it('produces identical AX topology for RegisteredApplication-only entry vs direct registration and supports @Module entry', async () => {
    const directApp = createApp();
    const directReg = await registerModuleAsync(directApp, RootSandboxModule);
    const directTree = tree(directApp);
    await directReg.shutdown();

    const regTreeCli = runCli(['tree', 'src/registered-entry.ts']);
    expect(regTreeCli.exitCode).toBe(0);
    const regTreeParsed = JSON.parse(regTreeCli.stdout) as { ok: boolean; data: unknown };
    expect(regTreeParsed.ok).toBe(true);
    expect(regTreeParsed.data).toEqual(directTree);

    const regReqCli = runCli(['request', '/api/v1/orders', '--entry', 'src/registered-entry.ts']);
    expect(regReqCli.exitCode).toBe(0);
    const regReqParsed = JSON.parse(regReqCli.stdout) as { ok: boolean; data: { status: number } };
    expect(regReqParsed.data.status).toBe(200);

    const regInspectCli = runCli(['inspect', 'src/registered-entry.ts']);
    expect(regInspectCli.exitCode).toBe(0);
    const regInspectParsed = JSON.parse(regInspectCli.stdout) as { ok: boolean; data: { modules: { name: string }[] } };
    expect(regInspectParsed.data.modules.map((m) => m.name)).toContain('RootSandboxModule');

    const modTreeCli = runCli(['tree', 'src/module-entry.ts']);
    expect(modTreeCli.exitCode).toBe(0);
    const modTreeParsed = JSON.parse(modTreeCli.stdout) as { ok: boolean; data: unknown };
    expect(modTreeParsed.data).toEqual(directTree);
  });

  it('fails safely with structured nextrush.error.v1 on missing, non-app, and broken entries', () => {
    const missing = runCli(['tree', 'src/does-not-exist.ts']);
    expect(missing.exitCode).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      schema: 'nextrush.cli.v1',
      ok: false,
      error: { schema: 'nextrush.error.v1', code: 'NR_ENTRY_NOT_FOUND', status: 404 },
    });

    const scratch = mkdtempSync(join(tmpdir(), 'nr-bad-entry-'));
    try {
      const emptyFile = join(scratch, 'empty.ts');
      writeFileSync(emptyFile, 'export const answer = 42;\n');
      const notApp = runCli(['tree', emptyFile]);
      expect(notApp.exitCode).toBe(1);
      expect(JSON.parse(notApp.stdout)).toMatchObject({
        ok: false,
        error: { schema: 'nextrush.error.v1', code: 'NR_ENTRY_NOT_APPLICATION', status: 422 },
      });

      const brokenFile = join(scratch, 'broken.ts');
      writeFileSync(brokenFile, 'throw new Error("boom at import");\n');
      const loadFailed = runCli(['tree', brokenFile]);
      expect(loadFailed.exitCode).toBe(1);
      expect(JSON.parse(loadFailed.stdout)).toMatchObject({
        ok: false,
        error: { schema: 'nextrush.error.v1', code: 'NR_ENTRY_LOAD_FAILED', status: 500 },
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it('attributes 400/401/403/404/405 in trace(), redacts secrets, enforces withOverrides, batch, snapshot, and createReceipt', async () => {
    const { app, registered } = await createSandboxApp();
    try {
      const t400 = await trace(app, '/api/v1/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer super-secret-jwt' },
        body: { title: 'x' },
      });
      expect(t400.schema).toBe('nextrush.trace.v1');
      expect(t400.status).toBe(400);
      expect(t400.attribution?.category).toBe('VALIDATION_400');
      expect(t400.overridesUsed).toBe(false);
      expect(t400.secretsRedacted).toBe(true);
      expect(JSON.stringify(t400)).not.toContain('super-secret-jwt');

      const t401 = await trace(app, '/api/v1/admin/metrics');
      expect(t401.status).toBe(401);
      expect(t401.attribution?.category).toBe('AUTH_401_403');

      const t403 = await trace(app, '/api/v1/admin/metrics', {
        headers: { authorization: 'Bearer valid-token' },
      });
      expect(t403.status).toBe(403);
      expect(t403.attribution?.category).toBe('AUTH_401_403');
      expect(JSON.stringify(t403)).not.toContain('valid-token');

      const t404 = await trace(app, '/api/v1/does-not-exist');
      expect(t404.status).toBe(404);
      expect(t404.attribution?.category).toBe('ROUTING_404_405');

      const t405 = await trace(app, '/health', { method: 'DELETE' });
      expect([404, 405]).toContain(t405.status);
      expect(t405.attribution?.category).toBe('ROUTING_404_405');
      expect(t405.attribution?.explain?.reason).toBe('METHOD_NOT_ALLOWED');

      const overridden = withOverrides(app, {
        headers: { authorization: 'Bearer admin-token' },
      });
      const tAdmin = await trace(overridden, '/api/v1/admin/metrics');
      expect(tAdmin.overridesUsed).toBe(true);
      expect(tAdmin.status).toBe(200);
      expect(JSON.stringify(tAdmin)).not.toContain('admin-token');

      const batchRes = await batch(app, [
        { method: 'GET', path: '/health', expect: { status: 200 } },
        { method: 'GET', path: '/api/v1/admin/metrics', expect: { status: 401 } },
        { method: 'GET', path: '/api/v1/orders', expect: { status: 200 } },
      ]);
      expect(batchRes.schema).toBe('nextrush.batch.v1');
      expect(batchRes.ok).toBe(true);
      expect(batchRes.summary).toEqual({ total: 3, passed: 3, failed: 0 });

      const snap = await snapshot(app, { probeGet: true, maxProbes: 5 });
      expect(snap.model.routes.length).toBe(10);
      expect(snap.probes?.length).toBeGreaterThan(0);

      const receipt = createReceipt(app, [
        { id: 'batch', status: 'PASS' },
        { id: 'perf', status: 'NOT_RUN' },
      ]);
      expect(receipt.schema).toBe('nextrush.receipt.v1');
      expect(receipt.ok).toBe(true);
      expect(receipt.summary).toEqual({ pass: 1, fail: 0, notRun: 1, skipped: 0 });
    } finally {
      await registered.shutdown();
    }
  });
});
