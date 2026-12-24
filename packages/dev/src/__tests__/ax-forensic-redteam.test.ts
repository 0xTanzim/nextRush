import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAxArgs } from '../commands/ax-args.js';
import { runAxCommand } from '../commands/ax-commands.js';
import { diffSnapshotFiles } from '../commands/snapshot-diff.js';

const temps: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('AX Forensic Red Team — @nextrush/dev CLI, docs, diff & real ax-sandbox workflows (AX-12..AX-16)', () => {
  it('AX-12a: nextrush docs resolves errors.json when invoked from a nested project directory', async () => {
    const nestedDir = resolve(process.cwd(), '../../examples/ax-sandbox/src');
    const res = await runAxCommand('docs', ['NOT_FOUND'], nestedDir);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.text) as { ok: boolean; data?: { kind?: string; code?: string } };
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.kind).toBe('error');
    expect(parsed.data?.code).toBe('NOT_FOUND');
  });

  it('AX-12b: nextrush docs returns structured guidance for doctor diagnostic codes instead of 404', async () => {
    const rootDir = resolve(process.cwd(), '../..');
    for (const code of [
      'NR_AX_OPAQUE_MIDDLEWARE',
      'NR_DI_SCOPE_BUBBLED',
      'NR_RTR_SHADOWED_ROUTE',
      'NR_RTR_DUPLICATE_ROUTE',
      'ERROR_HANDLER_AFTER_ROUTES',
      'NR_CHECK_UNUSED_PROVIDER',
      'NR_CHECK_UNWIRED_LIFECYCLE',
    ]) {
      const res = await runAxCommand('docs', [code], rootDir);
      expect(res.exitCode, `expected docs ${code} to succeed`).toBe(0);
      const parsed = JSON.parse(res.text) as {
        ok: boolean;
        data?: { kind?: string; code?: string; fix?: string };
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.data?.code).toBe(code);
      expect(typeof parsed.data?.fix).toBe('string');
      expect((parsed.data?.fix ?? '').length).toBeGreaterThan(0);
    }
  });

  it('AX-13a: agent-init resolves default entry relative to the passed cwd, not process.cwd()', async () => {
    const dir = makeTempDir('nr-agent-init-');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const app = {};\n');

    const res = await runAxCommand('agent-init', [], dir);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.text) as { ok: boolean; data?: { entry?: string } };
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.entry).toBe('src/app.ts');
  });

  it('AX-13b: nextrush docs GET looks up "GET" instead of dropping it into args.method and listing all capabilities', async () => {
    const rootDir = resolve(process.cwd(), '../..');
    const res = await runAxCommand('docs', ['GET'], rootDir);
    const parsed = JSON.parse(res.text) as { ok: boolean; data?: { capabilities?: unknown } };
    expect(parsed.data?.capabilities).toBeUndefined();
  });

  it('AX-14: snapshot-diff detects route schema, metadata, and origin changes in nextrush.model.v1 snapshots', () => {
    const dir = makeTempDir('nr-snap-diff-');
    const before = {
      schema: 'nextrush.model.v1',
      routes: [
        {
          method: 'POST',
          path: '/tasks',
          middleware: ['validate'],
          schemas: { body: { type: 'object', required: ['title'] } },
          metadata: { auth: false },
          origin: { file: 'src/tasks.ts', line: 10 },
        },
      ],
      mounts: [],
      middleware: [],
    };
    const after = {
      schema: 'nextrush.model.v1',
      routes: [
        {
          method: 'POST',
          path: '/tasks',
          middleware: ['validate'],
          schemas: { body: { type: 'object', required: ['title', 'priority'] } },
          metadata: { auth: true },
          origin: { file: 'src/tasks.ts', line: 42 },
        },
      ],
      mounts: [],
      middleware: [],
    };
    writeFileSync(join(dir, 'before.json'), JSON.stringify(before));
    writeFileSync(join(dir, 'after.json'), JSON.stringify(after));

    const outcome = diffSnapshotFiles('before.json', 'after.json', dir);
    expect(outcome.envelope.ok).toBe(true);
    const data = (outcome.envelope as { data: { changed: boolean; routes: { changed: { route: string; changes: string[] }[] } } }).data;
    expect(data.changed).toBe(true);
    expect(data.routes.changed).toEqual([
      {
        route: 'POST /tasks',
        changes: ['schemas', 'metadata', 'origin'],
      },
    ]);

    const secBefore = {
      schema: 'nextrush.model.v1',
      routes: [
        {
          method: 'POST',
          path: '/submit',
          middleware: ['csrf', 'helmet'],
          effects: 1 << 5,
          stages: [
            { name: 'csrf', securityCapabilities: ['csrf'] },
            { name: 'helmet' },
          ],
        },
      ],
      mounts: [],
      middleware: [],
    };
    const secAfter = {
      schema: 'nextrush.model.v1',
      routes: [
        {
          method: 'POST',
          path: '/submit',
          middleware: ['helmet'],
          effects: 1 << 5,
          stages: [{ name: 'helmet' }],
        },
      ],
      mounts: [],
      middleware: [],
    };
    writeFileSync(join(dir, 'sec-before.json'), JSON.stringify(secBefore));
    writeFileSync(join(dir, 'sec-after.json'), JSON.stringify(secAfter));
    const secDiff = diffSnapshotFiles('sec-before.json', 'sec-after.json', dir);
    expect(secDiff.envelope.ok).toBe(true);
    const secData = (
      secDiff.envelope as {
        data: {
          deltas: { category: string; route: string; reason: string }[];
          summary: { securityWeakened: number };
        };
      }
    ).data;
    expect(secData.summary.securityWeakened).toBe(1);
    expect(
      secData.deltas.some(
        (e) =>
          e.category === 'security-weakened' &&
          e.route === 'POST /submit' &&
          e.reason.includes('csrf')
      )
    ).toBe(true);

    const keyOrderA = join(dir, 'order-a.json');
    const keyOrderB = join(dir, 'order-b.json');
    writeFileSync(
      keyOrderA,
      JSON.stringify({
        model: {
          routes: [{ method: 'POST', path: '/tasks', metadata: { a: 1, b: 2 }, schemas: { body: { x: 1, y: 2 } } }],
          mounts: [],
          middleware: [],
        },
      }),
    );
    writeFileSync(
      keyOrderB,
      JSON.stringify({
        model: {
          routes: [{ method: 'POST', path: '/tasks', metadata: { b: 2, a: 1 }, schemas: { body: { y: 2, x: 1 } } }],
          mounts: [],
          middleware: [],
        },
      }),
    );
    const sameRes = diffSnapshotFiles(keyOrderA, keyOrderB, dir);
    expect((sameRes.envelope as { data: { changed: boolean } }).data.changed).toBe(false);
  });

  it('AX-16: parseAxArgs rejects CRLF, leading/trailing control chars, and invalid RFC token header names', () => {
    const badVal = parseAxArgs(['/health', '--header', 'x-user: alice\r\nX-Injected: pwn']);
    expect('schema' in badVal && badVal.schema === 'nextrush.error.v1').toBe(true);

    const badName = parseAxArgs(['/health', '--header', 'x-user\nfoo: alice']);
    expect('schema' in badName && badName.schema === 'nextrush.error.v1').toBe(true);

    const leadingCrlf = parseAxArgs(['/health', '--header', '\r\nx-user: alice\r\n']);
    expect('schema' in leadingCrlf && leadingCrlf.schema === 'nextrush.error.v1').toBe(true);

    const spaceInName = parseAxArgs(['/health', '--header', 'x user: alice']);
    expect('schema' in spaceInName && spaceInName.schema === 'nextrush.error.v1').toBe(true);
  });

  it('parseAxArgs rejects Unicode line separators and non-ByteString header values before Request construction', () => {
    const lineSep = parseAxArgs(['/health', '--header', 'x-user: a\u2028b']);
    expect('schema' in lineSep && lineSep.schema === 'nextrush.error.v1').toBe(true);

    const paraSep = parseAxArgs(['/health', '--header', 'x-user: a\u2029b']);
    expect('schema' in paraSep && paraSep.schema === 'nextrush.error.v1').toBe(true);

    const nonByte = parseAxArgs(['/health', '--header', 'x-user: a\u0100b']);
    expect('schema' in nonByte && nonByte.schema === 'nextrush.error.v1').toBe(true);
  });

  it('parseAxArgs accepts HTAB in header values and still rejects HTAB in header names', () => {
    const withTabValue = parseAxArgs(['/health', '--header', 'x-note: a\tb']);
    expect('schema' in withTabValue).toBe(false);
    if (!('schema' in withTabValue)) {
      expect(withTabValue.headers['x-note']).toBe('a\tb');
    }

    const tabInName = parseAxArgs(['/health', '--header', 'x\tnote: alice']);
    expect('schema' in tabInName && tabInName.schema === 'nextrush.error.v1').toBe(true);
  });

  it('Real AI-Agent E2E Workflow on examples/ax-sandbox: accurate middleware names, 400 schema, 401 culprit, and complete doctor', async () => {
    const sandboxDir = resolve(process.cwd(), '../../examples/ax-sandbox');

    const ctxRes = await runAxCommand('context', ['--entry', 'src/index.ts'], sandboxDir);
    expect(ctxRes.exitCode).toBe(0);
    const ctxData = (JSON.parse(ctxRes.text) as {
      data: {
        routes: { method: string; path: string; middleware: string[] }[];
        middleware: { name: string; state: string }[];
      };
    }).data;
    expect(ctxData.middleware.some((m) => m.name === 'bodyParser' && m.state === 'declared')).toBe(true);
    const tasksRoute = ctxData.routes.find((r) => r.method === 'POST' && r.path === '/api/v1/tasks');
    expect(tasksRoute?.middleware).toContain('validate');

    const req400 = await runAxCommand('request', ['/api/v1/tasks', '-X', 'POST', '-d', '{"title":"hi"}', '--entry', 'src/index.ts'], sandboxDir);
    expect(req400.exitCode).toBe(0);
    const d400 = (JSON.parse(req400.text) as {
      data: { status: number; attribution?: { category: string; expectedSchema?: unknown } };
    }).data;
    expect(d400.status).toBe(400);
    expect(d400.attribution?.category).toBe('VALIDATION_400');
    expect(Object.keys(d400.attribution?.expectedSchema as Record<string, unknown>)).toEqual(['body']);

    const req401 = await runAxCommand('request', ['/api/v1/admin/metrics', '--entry', 'src/index.ts'], sandboxDir);
    expect(req401.exitCode).toBe(0);
    const d401 = (JSON.parse(req401.text) as {
      data: { status: number; hops: { name: string }[]; attribution?: { category: string; culprit?: string } };
    }).data;
    expect(d401.status).toBe(401);
    expect(d401.hops.some((h) => h.name === 'bodyParser')).toBe(false);
    expect(d401.hops.length).toBeGreaterThanOrEqual(1);
    expect(d401.attribution?.category).toBe('AUTH_401_403');
    expect(typeof d401.attribution?.culprit).toBe('string');

    const docRes = await runAxCommand('doctor', ['--entry', 'src/index.ts'], sandboxDir);
    const docData = (JSON.parse(docRes.text) as {
      data: { checks: { code: string; target: string }[] };
    }).data;
    expect(docData.checks.some((c) => c.code === 'NR_CHECK_UNUSED_PROVIDER' && c.target === 'InternalAuditSecret')).toBe(true);
    const bubbled = docData.checks.filter((c) => c.target === 'OrdersController');
    expect(bubbled).toHaveLength(1);
  });
});
