import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const workspaceRoot = resolve(import.meta.dirname, '../../../..');

function linkWorkspaceNextrush(dir: string): void {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ax-extreme-fixture', type: 'module' }));
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
  mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
  symlinkSync(join(workspaceRoot, 'packages', 'nextrush'), join(dir, 'node_modules', 'nextrush'), 'dir');
  symlinkSync(join(workspaceRoot, 'packages', 'core'), join(dir, 'node_modules', '@nextrush', 'core'), 'dir');
  symlinkSync(join(workspaceRoot, 'packages', 'router'), join(dir, 'node_modules', '@nextrush', 'router'), 'dir');
}
import { parseAxArgs } from '../commands/ax-args.js';
import { runAxCommand } from '../commands/ax-commands.js';
import { runDoctorCommand } from '../commands/doctor.js';
import {
  getRepoRegistryDir,
  listStaleWorktrees,
  sweepStaleWorktrees,
} from '../commands/git-worktree.js';
import { normalizeDeterministicValue } from '../commands/ax-gate.js';
import { diffSnapshotFiles } from '../commands/snapshot-diff.js';
import { renderPlainText } from '../output/plain-text.js';
import { parseBatchStepsInput } from '../commands/ax-runtime.js';
import { runSubprocessIpc } from '../app-entry/subprocess-ipc.js';

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function initTempGitRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@nextrush.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'README.md'), 'init\n');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

const tempDirs: string[] = [];
function trackTemp(dir: string): string {
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Extreme Adversarial, Lifecycle & Property Suite — @nextrush/dev AX CLI', () => {
  describe('1. Git worktree security, symlink escape & corrupt manifest lifecycle (EXT-16, EXT-17)', () => {
    it('EXT-16: sweepStaleWorktrees and listStaleWorktrees never follow symlinks outside repoDir', () => {
      const repo = trackTemp(initTempGitRepo('nr-ext16-repo-'));
      const registryBase = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext16-reg-')));
      const victimDir = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext16-victim-')));
      const victimFile = join(victimDir, 'precious.txt');
      writeFileSync(victimFile, 'DO NOT DELETE');

      const repoDir = getRepoRegistryDir(repo, { registryBaseDir: registryBase });
      mkdirSync(repoDir, { recursive: true });
      const evilLink = join(repoDir, 'evil-symlink');
      symlinkSync(victimDir, evilLink, 'dir');

      const listed = listStaleWorktrees(repo, { registryBaseDir: registryBase, orphanGraceMs: 0 });
      expect(listed.some((e) => e.dir === evilLink)).toBe(false);

      const swept = sweepStaleWorktrees(repo, { registryBaseDir: registryBase, orphanGraceMs: 0, includeQuarantined: true });
      expect(existsSync(victimFile)).toBe(true);
      expect(swept.cleaned).not.toContain('evil-symlink');
    });

    it('EXT-17a: directory named worktree.json does not crash listStaleWorktrees or sweepStaleWorktrees with EISDIR', () => {
      const repo = trackTemp(initTempGitRepo('nr-ext17-repo-'));
      const registryBase = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext17-reg-')));
      const repoDir = getRepoRegistryDir(repo, { registryBaseDir: registryBase });
      const badEntry = join(repoDir, 'eisdir-entry');
      mkdirSync(join(badEntry, 'worktree.json'), { recursive: true });

      const listed = listStaleWorktrees(repo, { registryBaseDir: registryBase, orphanGraceMs: 0 });
      expect(listed.length).toBe(1);
      expect(listed[0]?.kind).toBe('corrupt');

      const swept = sweepStaleWorktrees(repo, { registryBaseDir: registryBase, orphanGraceMs: 0 });
      expect(swept.quarantined.length).toBe(1);
    });

    it('EXT-17b: sweepStaleWorktrees reports lockContended=true when active janitor lock is held', () => {
      const repo = trackTemp(initTempGitRepo('nr-ext17b-repo-'));
      const registryBase = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext17b-reg-')));
      const repoDir = getRepoRegistryDir(repo, { registryBaseDir: registryBase });
      mkdirSync(repoDir, { recursive: true });
      writeFileSync(
        join(repoDir, '.janitor.lock'),
        JSON.stringify({ pid: 999999, processStartTime: 'start-live', createdAt: new Date().toISOString() }),
      );

      const swept = sweepStaleWorktrees(repo, {
        registryBaseDir: registryBase,
        isPidAlive: (p) => p === 999999,
        getStartTime: (p) => (p === 999999 ? 'start-live' : undefined),
      });
      expect(swept.lockContended).toBe(true);
    });

    it('PROPERTY [seed=0xBEEF01]: worktree lifecycle sequence preserves active owners and cleans stale/corrupt/orphan entries safely', () => {
      const rand = createPrng(0xbeef01);
      const repo = trackTemp(initTempGitRepo('nr-wt-prop-'));
      const registryBase = trackTemp(mkdtempSync(join(tmpdir(), 'nr-wt-prop-reg-')));
      const repoDir = getRepoRegistryDir(repo, { registryBaseDir: registryBase });
      mkdirSync(repoDir, { recursive: true });

      const livePids = new Set<number>([1001, 1002]);
      const startTimes = new Map<number, string>([
        [1001, 't-1001'],
        [1002, 't-1002'],
      ]);
      const expectedAlive = new Set<string>();

      for (let i = 0; i < 30; i++) {
        const id = `entry-${String(i)}`;
        const entryDir = join(repoDir, id);
        mkdirSync(entryDir, { recursive: true });
        const kind = rand();
        if (kind < 0.25) {
          const pid = i % 2 === 0 ? 1001 : 1002;
          expectedAlive.add(id);
          writeFileSync(
            join(entryDir, 'worktree.json'),
            JSON.stringify({
              invocationId: id,
              pid,
              processStartTime: startTimes.get(pid),
              createdAt: new Date().toISOString(),
              repoRoot: repo,
              ref: 'HEAD',
              commit: 'abc',
              path: join(entryDir, 'wt'),
            }),
          );
          writeFileSync(
            join(entryDir, 'owner.lock'),
            JSON.stringify({ pid, processStartTime: startTimes.get(pid), invocationId: id }),
          );
        } else if (kind < 0.5) {
          writeFileSync(
            join(entryDir, 'worktree.json'),
            JSON.stringify({
              invocationId: id,
              pid: 99900 + i,
              processStartTime: 'dead-start',
              createdAt: new Date().toISOString(),
              repoRoot: repo,
              ref: 'HEAD',
              commit: 'abc',
              path: join(entryDir, 'wt'),
            }),
          );
        } else if (kind < 0.75) {
          writeFileSync(join(entryDir, 'worktree.json'), '{not-valid-json');
        }
      }

      const opts = {
        registryBaseDir: registryBase,
        orphanGraceMs: 0,
        isPidAlive: (p: number) => livePids.has(p),
        getStartTime: (p: number) => startTimes.get(p),
      };

      const firstSweep = sweepStaleWorktrees(repo, opts);
      for (const aliveId of expectedAlive) {
        expect(firstSweep.skippedActive).toContain(aliveId);
        expect(existsSync(join(repoDir, aliveId, 'worktree.json'))).toBe(true);
      }
      const secondSweep = sweepStaleWorktrees(repo, { ...opts, includeQuarantined: true });
      for (const aliveId of expectedAlive) {
        expect(secondSweep.skippedActive).toContain(aliveId);
        expect(existsSync(join(repoDir, aliveId))).toBe(true);
      }
      expect(secondSweep.errors).toHaveLength(0);
    });
  });

  describe('2. CLI argument hardening & prototype pollution defense (EXT-21, EXT-23, EXT-24)', () => {
    it('EXT-21a: rejects empty/whitespace --warmup and --threshold instead of coercing to 0', () => {
      const r1 = parseAxArgs(['--warmup', '']);
      expect('code' in r1 && r1.code).toBe('CLI_USAGE');
      const r2 = parseAxArgs(['--warmup', '   ']);
      expect('code' in r2 && r2.code).toBe('CLI_USAGE');
      const r3 = parseAxArgs(['--threshold', '']);
      expect('code' in r3 && r3.code).toBe('CLI_USAGE');
      const r4 = parseAxArgs(['--threshold', '   ']);
      expect('code' in r4 && r4.code).toBe('CLI_USAGE');
    });

    it('EXT-21b: rejects empty header name and prototype-polluting header keys', () => {
      const r1 = parseAxArgs(['-H', '   : value']);
      expect('code' in r1 && r1.code).toBe('CLI_USAGE');
      const r2 = parseAxArgs(['-H', '__proto__: evil']);
      expect('code' in r2 && r2.code).toBe('CLI_USAGE');
      const r3 = parseAxArgs(['-H', 'constructor: evil']);
      expect('code' in r3 && r3.code).toBe('CLI_USAGE');
      const r4 = parseAxArgs(['-H', 'prototype: evil']);
      expect('code' in r4 && r4.code).toBe('CLI_USAGE');
    });

    it('EXT-23a: benchmark rejects conflicting --base AND --baseline flags with CLI_USAGE', async () => {
      const dir = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext23-')));
      const entry = join(dir, 'app.mjs');
      writeFileSync(entry, 'export default {};\n');
      const res = await runAxCommand('benchmark', [entry, '--base', 'HEAD', '--baseline', 'base.json'], dir);
      expect(res.exitCode).toBe(1);
      const parsed = JSON.parse(res.text) as { ok: boolean; error?: { code?: string } };
      expect(parsed.ok).toBe(false);
      expect(parsed.error?.code).toBe('CLI_USAGE');
    });

    it('EXT-24a: schema command advertises benchmark v2 schemas', async () => {
      const res = await runAxCommand('schema', [], process.cwd());
      expect(res.exitCode).toBe(0);
      const parsed = JSON.parse(res.text) as { ok: boolean; data?: { schemas?: string[] } };
      expect(parsed.ok).toBe(true);
      expect(parsed.data?.schemas).toContain('nextrush.benchmark.v1');
      expect(parsed.data?.schemas).toContain('nextrush.benchmark-diff.v1');
      expect(parsed.data?.schemas).toContain('nextrush.benchmark-matrix.v1');
    });

    it('EXT-24b: doctor --env rejects unknown flags instead of silently ignoring typos', async () => {
      const res = await runDoctorCommand(['--env', '--clean'], process.cwd());
      expect(res.exitCode).toBe(1);
      const parsed = JSON.parse(res.text) as { ok: boolean; error?: { code?: string } };
      expect(parsed.ok).toBe(false);
      expect(parsed.error?.code).toBe('CLI_USAGE');
    });

    it('EXT-24c: snapshot-diff rejects directory paths cleanly as NR_SNAPSHOT_INVALID instead of EISDIR crash', () => {
      const dir = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext24c-')));
      const out = diffSnapshotFiles(dir, dir, dir);
      expect(out.exitCode).toBe(1);
      expect(out.envelope.ok).toBe(false);
      expect((out.envelope as { error?: { code?: string } }).error?.code).toBe('NR_SNAPSHOT_INVALID');
    });

    it('EXT-24d: plain-text renderDiffTable includes HEADERS DIFF column', () => {
      const rendered = renderPlainText({
        schema: 'nextrush.diff.v1',
        mode: 'live-git',
        base: 'HEAD',
        changed: true,
        responseDiffs: [
          {
            path: '/health',
            beforeStatus: 200,
            afterStatus: 200,
            bodyChanged: false,
            headersChanged: true,
            nonDeterministicFields: [],
          },
        ],
      });
      expect(rendered).toContain('HEADERS DIFF');
      expect(rendered).toContain('true');
    });
  });

  describe('3. Diff canonicalisation, array non-determinism & secret redaction (EXT-22)', () => {
    it('EXT-22a: redacts expanded secret key variants (apiKey, api_key, clientSecret, privateKey, jwt, access_token)', () => {
      const input = {
        apiKey: 'sk-live-1',
        api_key: 'sk-live-2',
        clientSecret: 'sec-3',
        privateKey: 'pem-4',
        sessionToken: 'sess-5',
        authToken: 'auth-6',
        access_token: 'at-7',
        refresh_token: 'rt-8',
        jwt: 'eyJ.abc.def',
        stripe_secret: 'whsec_99',
        webhook_api_key: 'whk_100',
        author: 'alice',
        safeField: 'visible',
      };
      const norm = normalizeDeterministicValue(input) as Record<string, unknown>;
      expect(norm.apiKey).toBe('[REDACTED]');
      expect(norm.api_key).toBe('[REDACTED]');
      expect(norm.clientSecret).toBe('[REDACTED]');
      expect(norm.privateKey).toBe('[REDACTED]');
      expect(norm.sessionToken).toBe('[REDACTED]');
      expect(norm.authToken).toBe('[REDACTED]');
      expect(norm.access_token).toBe('[REDACTED]');
      expect(norm.refresh_token).toBe('[REDACTED]');
      expect(norm.jwt).toBe('[REDACTED]');
      expect(norm.stripe_secret).toBe('[REDACTED]');
      expect(norm.webhook_api_key).toBe('[REDACTED]');
      expect(norm.author).toBe('alice');
      expect(norm.safeField).toBe('visible');
    });

    it('EXT-22b: diff --base strips non-deterministic fields inside arrays of objects without false bodyChanged', async () => {
      const repo = trackTemp(initTempGitRepo('nr-ext22b-'));
      linkWorkspaceNextrush(repo);
      writeFileSync(join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
      const appCode = `
import { createApp } from '@nextrush/core';
const app = createApp();
const mw = async (ctx) => {
  if (ctx.path === '/items') {
    ctx.json({ items: [{ id: 1, roll: Math.random() }, { id: 2, roll: Math.random() }] });
    return;
  }
  ctx.json({ ok: true });
};
app.use(mw);
app.router = {
  routes: () => mw,
  compileRoutes: () => [
    {
      id: 2,
      method: 'GET',
      pattern: '/items',
      staticSegments: ['items'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'route-first-lean',
      stages: [{ kind: 5, name: 'items', fn: mw }],
      handler: mw,
      autoHead: false,
    },
  ],
  compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
};
export default app;
`;
      writeFileSync(join(repo, 'app.mjs'), appCode);
      execFileSync('git', ['add', 'package.json', '.gitignore', 'pnpm-lock.yaml', 'app.mjs'], { cwd: repo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'add app'], { cwd: repo, stdio: 'ignore' });

      const res = await runAxCommand('diff', ['--entry', join(repo, 'app.mjs'), '--base', 'HEAD'], repo);
      expect(res.exitCode).toBe(0);
      const parsed = JSON.parse(res.text) as {
        ok: boolean;
        data?: { changed?: boolean; responseDiffs?: { path: string; bodyChanged: boolean; nonDeterministicFields: string[] }[] };
      };
      expect(parsed.ok).toBe(true);
      const itemsDiff = parsed.data?.responseDiffs?.find((d) => d.path === '/items');
      expect(itemsDiff).toMatchObject({ path: '/items' });
      expect(itemsDiff?.bodyChanged).toBe(false);
      expect((itemsDiff?.nonDeterministicFields.length ?? 0)).toBeGreaterThanOrEqual(2);
    }, 30_000);

    it('PROPERTY [seed=0xD1FF01]: normalizeDeterministicValue is key-order invariant, idempotent, and never leaks secrets', () => {
      const rand = createPrng(0xd1ff01);
      const secretNames = ['password', 'apiKey', 'api_key', 'clientSecret', 'access_token', 'authorization', 'jwt'];
      const safeNames = ['id', 'name', 'count', 'status', 'tags'];

      for (let i = 0; i < 100; i++) {
        const entries: [string, unknown][] = [];
        for (const k of safeNames) {
          if (rand() < 0.7) entries.push([k, rand() < 0.5 ? Math.floor(rand() * 100) : `val-${String(i)}`]);
        }
        const secretKey = secretNames[Math.floor(rand() * secretNames.length)]!;
        const secretVal = `SUPER_SECRET_${String(i)}_${String(Math.floor(rand() * 1e9))}`;
        entries.push([secretKey, secretVal]);
        entries.push(['createdAt', '2026-12-10T10:00:00.000Z']);

        const objA = Object.fromEntries(entries);
        const objB = Object.fromEntries([...entries].reverse());

        const normA = normalizeDeterministicValue(objA);
        const normB = normalizeDeterministicValue(objB);
        const normA2 = normalizeDeterministicValue(normA);

        const sA = JSON.stringify(normA);
        const sB = JSON.stringify(normB);
        expect(sA).toBe(sB);
        expect(JSON.stringify(normA2)).toBe(sA);
        expect(sA).not.toContain(secretVal);
      }
    });
  });

  describe('4. Subprocess timeout parity & CLI input fuzzing (EXT-19, EXT-20)', () => {
    it('EXT-19 + EXT-20: request --runtime node --timeout 150 returns NR_REQUEST_TIMEOUT (504) instead of killing worker during startup', async () => {
      const dir = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext19-')));
      linkWorkspaceNextrush(dir);
      const appFile = join(dir, 'hang-app.mjs');
      writeFileSync(
        appFile,
        `
import { createApp } from '@nextrush/core';
const app = createApp();
const mw = async (ctx) => {
  if (ctx.path === '/hang') {
    await new Promise(() => {});
    return;
  }
  ctx.json({ ok: true });
};
app.use(mw);
app.router = {
  routes: () => mw,
  compileRoutes: () => [
    {
      id: 2,
      method: 'GET',
      pattern: '/hang',
      staticSegments: ['hang'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'route-first-lean',
      stages: [{ kind: 5, name: 'hang', fn: mw }],
      handler: mw,
      autoHead: false,
    },
    {
      id: 3,
      method: 'GET',
      pattern: '/ok',
      staticSegments: ['ok'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'route-first-lean',
      stages: [{ kind: 5, name: 'ok', fn: mw }],
      handler: mw,
      autoHead: false,
    },
  ],
  compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
};
export default app;
`,
      );

      const okRes = await runAxCommand('request', [appFile, '/ok', '--runtime', 'node', '--timeout', '150'], dir);
      expect(okRes.exitCode).toBe(0);
      const okJson = JSON.parse(okRes.text) as { ok: boolean; data?: { status?: number } };
      expect(okJson.ok).toBe(true);
      expect(okJson.data?.status).toBe(200);

      const hangRes = await runAxCommand('request', [appFile, '/hang', '--runtime', 'node', '--timeout', '150'], dir);
      expect(hangRes.exitCode).toBe(1);
      const hangJson = JSON.parse(hangRes.text) as { ok: boolean; error?: { code?: string; status?: number } };
      expect(hangJson.ok).toBe(false);
      expect(hangJson.error?.code).toBe('NR_REQUEST_TIMEOUT');
      expect(hangJson.error?.status).toBe(504);
    }, 30_000);

    it('EXT-26: runSubprocessIpc short-circuits pre-aborted AbortSignal without spawning child process or side effects', async () => {
      const dir = trackTemp(mkdtempSync(join(tmpdir(), 'nr-ext26-')));
      const marker = join(dir, 'should-not-exist.txt');
      const controller = new AbortController();
      controller.abort();

      const res = await runSubprocessIpc({
        command: '__nonexistent_binary_ext26__',
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'spawned')`],
        cwd: dir,
        signal: controller.signal,
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('NR_SUBPROCESS_ABORTED');
        expect(res.exitCode).toBeNull();
      }
      expect(existsSync(marker)).toBe(false);
    });

    it('PROPERTY [seed=0xCL1F01]: parseAxArgs and parseBatchStepsInput never throw unstructured exceptions on fuzzed inputs', () => {
      const rand = createPrng(0xc11f01);
      const pool = [
        '--unknown-flag',
        '--warmup',
        '--threshold',
        '--runs',
        '--header',
        '-H',
        '-X',
        'GET',
        'POST',
        '/api/v1',
        '',
        '   ',
        '__proto__: x',
        'NaN',
        'Infinity',
        '-1',
        '0',
        '🚀/unicode',
      ];
      for (let i = 0; i < 200; i++) {
        const len = Math.floor(rand() * 8);
        const argv: string[] = [];
        for (let j = 0; j < len; j++) {
          argv.push(pool[Math.floor(rand() * pool.length)]!);
        }
        const parsed = parseAxArgs(argv);
        expect(typeof parsed).toBe('object');
        expect(parsed).not.toBeNull();
      }

      const jsonlPayloads = [
        '',
        '   \n# comment\n',
        '{bad json}',
        '{"path":""}',
        '{"path":123}',
        '[{"path":"/ok"}]',
        '{"path":"/a"}\n{"path":"/b"}\n{"broken":',
        'null',
        '[]',
      ];
      for (const raw of jsonlPayloads) {
        const res = parseBatchStepsInput(raw);
        if (Array.isArray(res)) {
          for (const step of res) {
            expect(typeof step.path).toBe('string');
            expect((step.path as string).length).toBeGreaterThan(0);
          }
        } else {
          const envelope = res as Exclude<typeof res, readonly Record<string, unknown>[]>;
          expect(envelope.schema).toBe('nextrush.error.v1');
          expect(envelope.code).toMatch(/^NR_/);
          expect(typeof envelope.status).toBe('number');
        }
      }
    });
  });
});
