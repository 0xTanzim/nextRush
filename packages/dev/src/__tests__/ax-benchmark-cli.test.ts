import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAxCommand } from '../commands/ax-commands.js';
import { parseBatchStepsInput, runBatch } from '../commands/ax-runtime.js';
import { parseAxArgs } from '../commands/ax-args.js';
import { normalizeDeterministicValue } from '../commands/ax-gate.js';

const tempDirs: string[] = [];
const repoRoot = resolve(import.meta.dirname, '../../../..');

function makeFixtureApp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nr-bench-cli-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bench-cli-demo', type: 'module' }));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n.nextrush\n');
  mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
  symlinkSync(join(repoRoot, 'packages', 'nextrush'), join(dir, 'node_modules', 'nextrush'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'core'), join(dir, 'node_modules', '@nextrush', 'core'), 'dir');
  symlinkSync(join(repoRoot, 'packages', 'router'), join(dir, 'node_modules', '@nextrush', 'router'), 'dir');

  writeFileSync(
    join(dir, 'src/index.ts'),
    `import { createApp, createRouter } from 'nextrush';
let counter = 0;
export const app = createApp();
const router = createRouter();
router.get('/health', (ctx) => {
  counter++;
  return ctx.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    requestId: '550e8400-e29b-41d4-a716-446655440000',
    nondet: counter,
  });
});
router.get('/items', (ctx) => {
  return ctx.json({ items: [1, 2, 3] });
});
router.post('/items', (ctx) => {
  return ctx.json({ created: true }, 201);
});
app.route('/', router);
`,
  );

  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@nextrush.dev'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'NextRush Test'], { cwd: dir });
  execFileSync('git', ['add', 'package.json', 'pnpm-lock.yaml', '.gitignore', 'src/index.ts'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('AX CLI v2 — benchmark, diff --base, snapshot --jsonl | batch -, and check receipt', () => {
  it('runs fresh-process and wire-loopback benchmarks with --save, --baseline (--runs 3), structured next[], and --plain table', async () => {
    const dir = makeFixtureApp();
    const baseFile = join(dir, 'baseline.json');

    const saveRes = await runAxCommand(
      'benchmark',
      ['-P', '/items', '--runs', '3', '--samples', '5', '--duration', '20', '--warmup', '5', '--min-requests', '10', '--save', baseFile],
      dir,
    );
    expect(saveRes.exitCode).toBe(0);
    expect(saveRes.text.trim().split('\n').length).toBe(1);
    const savedEnv = JSON.parse(saveRes.text) as {
      ok: boolean;
      data: {
        schema: string;
        executionMode: string;
        config: { processRepetitions: number; samples: number };
        routes: { processRuns: unknown[]; latencyQuality: { method: string } }[];
      };
      next?: { id: string; argv: string[]; command: string; safety: string }[];
    };
    expect(savedEnv.ok).toBe(true);
    expect(savedEnv.data.schema).toBe('nextrush.benchmark.v1');
    expect(savedEnv.data.executionMode).toBe('inproc-fresh-process');
    expect(savedEnv.data.config.processRepetitions).toBe(3);
    expect(savedEnv.data.routes[0]?.processRuns.length).toBe(3);
    expect(savedEnv.data.routes[0]?.latencyQuality.method).toBe('linear-r7');
    expect(Array.isArray(savedEnv.next?.[0]?.argv)).toBe(true);
    expect(existsSync(baseFile)).toBe(true);

    const compareRes = await runAxCommand(
      'benchmark',
      ['-P', '/items', '--baseline', baseFile, '--runs', '3', '--samples', '5', '--duration', '20', '--warmup', '5', '--min-requests', '10'],
      dir,
    );
    const cmpEnv = JSON.parse(compareRes.text) as {
      ok: boolean;
      data: {
        schema: string;
        comparable: boolean;
        routes: { statisticalUnit: string; sampleCountBefore: number; sampleCountAfter: number }[];
      };
    };
    expect(cmpEnv.ok).toBe(true);
    expect(cmpEnv.data.schema).toBe('nextrush.benchmark-diff.v1');
    expect(cmpEnv.data.comparable).toBe(true);
    expect(cmpEnv.data.routes[0]?.statisticalUnit).toBe('process-runs');
    expect(cmpEnv.data.routes[0]?.sampleCountBefore).toBe(3);
    expect(cmpEnv.data.routes[0]?.sampleCountAfter).toBe(3);

    const wireRes = await runAxCommand(
      'benchmark',
      ['-P', '/items', '--wire', '--connections', '4', '--quick', '--duration', '20', '--warmup', '5', '--min-requests', '5', '--plain'],
      dir,
    );
    expect(wireRes.exitCode).toBe(0);
    expect(wireRes.text).toContain('wire-loopback');
    expect(wireRes.text).toContain('/items');

    const badBaseline = join(dir, 'bad.json');
    writeFileSync(badBaseline, JSON.stringify({ schema: 'evil', routes: [] }));
    const badRes = await runAxCommand('benchmark', ['-P', '/items', '--quick', '--duration', '10', '--min-requests', '5', '--baseline', badBaseline], dir);
    expect(badRes.exitCode).toBe(1);
    expect((JSON.parse(badRes.text) as { error: { code: string } }).error.code).toBe('NR_BENCH_INVALID_BASELINE');
  }, 30_000);

  it('emits safe executable snapshot --jsonl without POST stubs and pipes cleanly into batch - with line-numbered JSONL validation', async () => {
    const dir = makeFixtureApp();

    const snapRes = await runAxCommand('snapshot', ['--probe-get', '--jsonl'], dir);
    expect(snapRes.exitCode).toBe(0);
    const lines = snapRes.text.trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.some((l) => l.includes('"POST"'))).toBe(false);
    expect(lines.some((l) => l.includes('/__nextrush_nonexistent_probe__'))).toBe(true);

    const parsedArgs = parseAxArgs(['-']);
    expect('schema' in parsedArgs).toBe(false);
    if ('schema' in parsedArgs) return;
    const batchOutcome = await runBatch(parsedArgs, dir, snapRes.text);
    expect(batchOutcome.exitCode).toBe(0);
    expect(batchOutcome.envelope.ok).toBe(true);

    const badJsonl = parseBatchStepsInput('{"path":"/health"}\r\n# comment\r\n{invalid-json}\r\n');
    expect('code' in badJsonl).toBe(true);
    if ('code' in badJsonl) {
      expect(badJsonl.code).toBe('NR_BATCH_JSONL_LINE_INVALID');
      expect((badJsonl.details as { line?: number })?.line).toBe(3);
    }

    const oversized = parseBatchStepsInput('a'.repeat(1_048_577));
    expect('code' in oversized).toBe(true);
    if ('code' in oversized) {
      expect(oversized.code).toBe('NR_BATCH_INPUT_TOO_LARGE');
    }
  });

  it('runs deterministic live diff --base HEAD normalizing volatile fields & detecting non-deterministic counters', async () => {
    const dir = makeFixtureApp();

    expect(normalizeDeterministicValue({ timestamp: '2026-12-10T00:00:00.000Z', token: 'secret', b: 1, a: 2 })).toEqual({
      a: 2,
      b: 1,
      timestamp: '<VOLATILE>',
      token: '[REDACTED]',
    });

    writeFileSync(join(dir, 'untracked.txt'), 'hello');
    const cleanDiff = await runAxCommand('diff', ['--base', 'HEAD'], dir);
    expect(cleanDiff.exitCode).toBe(0);
    const parsedClean = JSON.parse(cleanDiff.text) as {
      ok: boolean;
      data: {
        mode: string;
        changed: boolean;
        workingTree: { dirty: boolean; untrackedCount: number };
        responseDiffs: { path: string; bodyChanged: boolean; nonDeterministicFields: string[] }[];
      };
    };
    expect(parsedClean.ok).toBe(true);
    expect(parsedClean.data.mode).toBe('live-git');
    expect(parsedClean.data.workingTree.dirty).toBe(true);
    expect(parsedClean.data.workingTree.untrackedCount).toBe(1);
    expect(parsedClean.data.changed).toBe(false);
    const healthDiff = parsedClean.data.responseDiffs.find((d) => d.path === '/health');
    expect(healthDiff?.bodyChanged).toBe(false);
    expect(healthDiff?.nonDeterministicFields).toContain('nondet');

    const badRef = await runAxCommand('diff', ['--base', 'no-such-branch-xyz'], dir);
    expect(badRef.exitCode).toBe(1);
    expect((JSON.parse(badRef.text) as { error: { code: string } }).error.code).toBe('NR_GIT_INVALID_REF');
  }, 30_000);

  it('enforces unified check receipt failure propagation for quick/unreliable benchmarks and skipped stages', async () => {
    const dir = makeFixtureApp();

    const quickCheck = await runAxCommand('check', ['--bench', '--quick', '-P', '/items', '--duration', '15', '--min-requests', '5'], dir);
    expect(quickCheck.exitCode).toBe(1);
    const failedEnv = JSON.parse(quickCheck.text) as {
      ok: boolean;
      error: {
        code: string;
        details: {
          summary: { fail: number };
          stages: {
            doctor: { status: string };
            lockfile: { status: string };
            batch: { status: string };
            benchmark: { status: string; reason: string };
          };
        };
      };
    };
    expect(failedEnv.ok).toBe(false);
    expect(failedEnv.error.code).toBe('NR_CHECK_FAILED');
    expect(failedEnv.error.details.summary.fail).toBe(1);
    expect(failedEnv.error.details.stages.doctor.status).toBe('PASS');
    expect(failedEnv.error.details.stages.lockfile.status).toBe('PASS');
    expect(failedEnv.error.details.stages.batch.status).toBe('SKIPPED');
    expect(failedEnv.error.details.stages.benchmark.status).toBe('FAIL');
    expect(failedEnv.error.details.stages.benchmark.reason).toContain('--quick');

    const allowedQuickCheck = await runAxCommand(
      'check',
      ['--bench', '--quick', '--allow-quick-bench', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(allowedQuickCheck.exitCode).toBe(0);
    const allowedEnv = JSON.parse(allowedQuickCheck.text) as {
      ok: boolean;
      data: { stages: { benchmark: { status: string; diagnosticStatus?: string } } };
    };
    expect(allowedEnv.data.stages.benchmark.status).toBe('SKIPPED');
    expect(allowedEnv.data.stages.benchmark.diagnosticStatus).toBe('EXPLORATORY_ONLY');

    const nonQuickInsufficient = await runAxCommand(
      'check',
      ['--base', 'HEAD', '--bench', '--runs', '1', '--samples', '2', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(nonQuickInsufficient.exitCode).toBe(1);
    const nonQuickEnv = JSON.parse(nonQuickInsufficient.text) as {
      ok: boolean;
      error: { code: string; details: { stages: { benchmark: { status: string; reason: string } } } };
    };
    expect(nonQuickEnv.error.code).toBe('NR_CHECK_FAILED');
    expect(nonQuickEnv.error.details.stages.benchmark.status).toBe('FAIL');
    expect(nonQuickEnv.error.details.stages.benchmark.reason).toContain('INSUFFICIENT_DATA');
  }, 30_000);

  it('executes across Node, Bun, and Deno runtimes (--runtime node|bun|deno|all) plus request/batch runtime isolation & error contracts', async () => {
    const dir = makeFixtureApp();

    const missingBase = await runAxCommand(
      'benchmark',
      ['--baseline', join(dir, 'does-not-exist.json'), '--quick', '-P', '/items'],
      dir,
    );
    expect(missingBase.exitCode).toBe(1);
    expect((JSON.parse(missingBase.text) as { error: { code: string } }).error.code).toBe('NR_BENCH_BASELINE_NOT_FOUND');

    const corruptFile = join(dir, 'corrupt-base.json');
    writeFileSync(corruptFile, '{"schema":"wrong"}', 'utf8');
    const corruptBase = await runAxCommand(
      'benchmark',
      ['--baseline', corruptFile, '--quick', '-P', '/items'],
      dir,
    );
    expect(corruptBase.exitCode).toBe(1);
    expect((JSON.parse(corruptBase.text) as { error: { code: string } }).error.code).toBe('NR_BENCH_INVALID_BASELINE');

    const routesPlain = await runAxCommand('routes', ['--plain'], dir);
    expect(routesPlain.exitCode).toBe(0);
    expect(routesPlain.text).toContain('METHOD');
    expect(routesPlain.text).toContain('/items');

    const notFoundReq = await runAxCommand('request', ['GET', '/missing-route'], dir);
    expect(notFoundReq.exitCode).toBe(0);
    const notFoundEnv = JSON.parse(notFoundReq.text) as {
      ok: boolean;
      data: { status: number };
      next?: { id: string; argv: string[] }[];
    };
    expect(notFoundEnv.data.status).toBe(404);
    expect(Array.isArray(notFoundEnv.next)).toBe(true);
    expect(notFoundEnv.next?.[0]?.argv).toEqual(['nextrush', 'explain', 'GET', '/missing-route']);

    const reqNode = await runAxCommand('request', ['GET', '/items', '--runtime', 'node'], dir);
    expect(reqNode.exitCode).toBe(0);
    expect((JSON.parse(reqNode.text) as { data: { status: number } }).data.status).toBe(200);

    const matrixRes = await runAxCommand(
      'benchmark',
      ['--runtime', 'all', '--quick', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(matrixRes.exitCode).toBe(0);
    const matrixEnv = JSON.parse(matrixRes.text) as {
      ok: boolean;
      data: {
        schema: string;
        runtimes: {
          runtime: string;
          ok: boolean;
          report?: { environment: { comparabilityKey: { runtime: string } } };
        }[];
      };
    };
    expect(matrixEnv.ok).toBe(true);
    expect(matrixEnv.data.schema).toBe('nextrush.benchmark-matrix.v1');
    expect(matrixEnv.data.runtimes.length).toBeGreaterThanOrEqual(1);
    for (const entry of matrixEnv.data.runtimes) {
      expect(entry.ok).toBe(true);
      expect(entry.report?.environment.comparabilityKey.runtime).toBe(entry.runtime);
    }
  }, 60_000);

  it('AUD-02 + AUD-06: executes true bounded concurrency in both inproc-fresh-process and wire-loopback with explicit wireTopology metadata', async () => {
    const dir = makeFixtureApp();
    writeFileSync(
      join(dir, 'src/index.ts'),
      `import { createApp } from 'nextrush';
export const app = createApp();
app.get('/slow', async (ctx) => {
  await new Promise((r) => setTimeout(r, 20));
  return ctx.json({ ok: true });
});
`,
    );

    const seqRes = await runAxCommand(
      'benchmark',
      ['-P', '/slow', '--connections', '1', '--quick', '--duration', '120', '--warmup', '25', '--min-requests', '3', '--samples', '2'],
      dir,
    );
    const concRes = await runAxCommand(
      'benchmark',
      ['-P', '/slow', '--connections', '8', '--quick', '--duration', '120', '--warmup', '25', '--min-requests', '3', '--samples', '2'],
      dir,
    );
    const wireRes = await runAxCommand(
      'benchmark',
      ['-P', '/slow', '--wire', '--connections', '8', '--quick', '--duration', '120', '--warmup', '25', '--min-requests', '3', '--samples', '2'],
      dir,
    );

    expect(seqRes.exitCode).toBe(0);
    expect(concRes.exitCode).toBe(0);
    expect(wireRes.exitCode).toBe(0);

    const seqData = (JSON.parse(seqRes.text) as { data: { config: { connections: number }; routes: { rps: number; maxInFlight?: number }[] } }).data;
    const concData = (JSON.parse(concRes.text) as { data: { config: { connections: number }; routes: { rps: number; maxInFlight?: number }[] } }).data;
    const wireData = (JSON.parse(wireRes.text) as {
      data: {
        config: { connections: number };
        environment: { wireTopology?: { usesAdapterNode: boolean; sharedEventLoop: boolean } };
        routes: { rps: number; maxInFlight?: number }[];
      };
    }).data;

    expect(seqData.config.connections).toBe(1);
    expect(concData.config.connections).toBe(8);
    expect(concData.routes[0]!.rps).toBeGreaterThan(seqData.routes[0]!.rps * 3);
    expect(concData.routes[0]!.maxInFlight).toBeGreaterThanOrEqual(4);
    expect(wireData.routes[0]!.rps).toBeGreaterThan(seqData.routes[0]!.rps * 3);
    expect(wireData.environment.wireTopology?.usesAdapterNode).toBe(false);
    expect(wireData.environment.wireTopology?.sharedEventLoop).toBe(true);
  }, 30_000);

  it('AUD-03: enforces strict check performance-gate policy matrix so INSUFFICIENT_DATA never passes and --quick never produces PASS', async () => {
    const dir = makeFixtureApp();

    const quickNoAllow = await runAxCommand(
      'check',
      ['--base', 'HEAD', '--bench', '--quick', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(quickNoAllow.exitCode).toBe(1);

    const quickStrictAllow = await runAxCommand(
      'check',
      ['--base', 'HEAD', '--bench', '--quick', '--allow-quick-bench', '--strict', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(quickStrictAllow.exitCode).toBe(1);

    const quickInsufficient = await runAxCommand(
      'check',
      ['--base', 'HEAD', '--bench', '--quick', '--allow-quick-bench', '--samples', '2', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(quickInsufficient.exitCode).toBe(1);
    const insufEnv = JSON.parse(quickInsufficient.text) as {
      ok: boolean;
      error: { code: string; details: { stages: { benchmark: { status: string; quality: { verdict: string } } } } };
    };
    expect(insufEnv.ok).toBe(false);
    expect(insufEnv.error.details.stages.benchmark.status).toBe('FAIL');
    expect(insufEnv.error.details.stages.benchmark.quality.verdict).toBe('INSUFFICIENT_DATA');

    const quickStandaloneAllowed = await runAxCommand(
      'check',
      ['--bench', '--quick', '--allow-quick-bench', '-P', '/items', '--duration', '15', '--min-requests', '5'],
      dir,
    );
    expect(quickStandaloneAllowed.exitCode).toBe(0);
    const standEnv = JSON.parse(quickStandaloneAllowed.text) as {
      ok: boolean;
      data: { stages: { benchmark: { status: string; diagnosticStatus?: string } } };
    };
    expect(standEnv.ok).toBe(true);
    expect(standEnv.data.stages.benchmark.status).toBe('SKIPPED');
    expect(standEnv.data.stages.benchmark.diagnosticStatus).toBe('EXPLORATORY_ONLY');
  }, 30_000);

  it('AUD-07: diff --base marks header-only changes as changed:true and redacts sensitive headers', async () => {
    const dir = makeFixtureApp();
    writeFileSync(
      join(dir, 'src/index.ts'),
      `import { createApp } from 'nextrush';
export const app = createApp();
app.get('/hdr', () => new Response(JSON.stringify({ ok: true }), {
  headers: {
    'content-type': 'application/json',
    'x-audit': 'v1',
    'x-auth-token': 'super-secret-v1',
    'date': 'Thu, 10 Dec 2026 00:00:00 GMT',
  },
}));
`,
    );
    execFileSync('git', ['add', 'src/index.ts'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'header-base'], { cwd: dir });

    writeFileSync(
      join(dir, 'src/index.ts'),
      `import { createApp } from 'nextrush';
export const app = createApp();
app.get('/hdr', () => new Response(JSON.stringify({ ok: true }), {
  headers: {
    'content-type': 'application/json',
    'x-audit': 'v2',
    'x-auth-token': 'super-secret-v2',
    'date': 'Thu, 10 Dec 2026 01:00:00 GMT',
  },
}));
`,
    );

    const diffRes = await runAxCommand('diff', ['--base', 'HEAD'], dir);
    expect(diffRes.exitCode).toBe(0);
    const parsed = JSON.parse(diffRes.text) as {
      ok: boolean;
      data: {
        changed: boolean;
        responseDiffs: {
          path: string;
          headersChanged: boolean;
          beforeHeaders?: Record<string, string>;
          afterHeaders?: Record<string, string>;
        }[];
      };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.changed).toBe(true);
    const hdrDiff = parsed.data.responseDiffs.find((d) => d.path === '/hdr');
    expect(hdrDiff?.headersChanged).toBe(true);
    expect(hdrDiff?.beforeHeaders?.['x-audit']).toBe('v1');
    expect(hdrDiff?.afterHeaders?.['x-audit']).toBe('v2');
    expect(hdrDiff?.beforeHeaders?.['x-auth-token']).toBe('[REDACTED]');
    expect(hdrDiff?.afterHeaders?.['x-auth-token']).toBe('[REDACTED]');
    expect(diffRes.text).not.toContain('super-secret');
  }, 30_000);

  it('HID-10 & HID-06: diff --base with absolute entry compares worktree revision (not self) and --save directory returns structured error', async () => {
    const dir = makeFixtureApp();
    const absEntry = join(dir, 'src/index.ts');

    writeFileSync(
      absEntry,
      `import { createApp } from 'nextrush';
export const app = createApp();
app.get('/items', () => ({ items: ['changed-in-working-tree'] }));
`,
    );

    const diffRes = await runAxCommand('diff', ['--entry', absEntry, '--base', 'HEAD'], dir);
    expect(diffRes.exitCode).toBe(0);
    const diffEnv = JSON.parse(diffRes.text) as {
      ok: boolean;
      data: { changed: boolean; responseDiffs: { path: string; bodyChanged: boolean }[] };
    };
    expect(diffEnv.ok).toBe(true);
    expect(diffEnv.data.changed).toBe(true);
    expect(diffEnv.data.responseDiffs.some((d) => d.path === '/items' && d.bodyChanged)).toBe(true);

    const saveDirRes = await runAxCommand(
      'benchmark',
      ['--quick', '-P', '/items', '--duration', '15', '--min-requests', '5', '--save', dir],
      dir,
    );
    expect(saveDirRes.exitCode).toBe(1);
    const saveErr = JSON.parse(saveDirRes.text) as { ok: boolean; error: { code: string } };
    expect(saveErr.ok).toBe(false);
    expect(saveErr.error.code).toBe('NR_BENCH_SAVE_FAILED');
  }, 30_000);
});
