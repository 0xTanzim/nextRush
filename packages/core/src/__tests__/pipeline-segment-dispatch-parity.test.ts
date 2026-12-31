import { appFetch } from './_shared/test-fetch';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context, Middleware, Router } from '@nextrush/types';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { GOLDEN_ORACLE_COMMIT, PIPELINE_PARITY_SEEDS } from './_shared/pipeline-oracle-seeds';

interface ParityResponseSnapshot {
  readonly status: number;
  readonly allow: string | null;
  readonly xTrace: string | null;
  readonly body: unknown;
  readonly stageTrace: readonly string[];
}

interface CandidateRouterInstance extends Router {
  mount(path: string | readonly string[], router: Router): this;
}

interface GoldenNamespace {
  createApp: (options?: { router?: Router; errorHandler?: (err: unknown, ctx: Context) => unknown }) => ReturnType<typeof createApp>;
  createRouter: (options?: {
    prefix?: string;
    caseSensitive?: boolean;
    strict?: boolean;
    decode?: boolean;
  }) => CandidateRouterInstance;
}

const GOLDEN_PACKAGES = ['types', 'errors', 'stream', 'runtime', 'router', 'core'] as const;

function findRepoRoot(): string {
  return path.resolve(import.meta.dirname, '..', '..', '..', '..');
}

function ensureGoldenDist(repoRoot: string): GoldenNamespacePaths {
  const worktreeDir = path.join(tmpdir(), `nextrush-golden-oracle-${GOLDEN_ORACLE_COMMIT}`);
  const readyMarker = path.join(worktreeDir, '.oracle-built');

  const coreDist = path.join(worktreeDir, 'packages', 'core', 'dist', 'index.js');
  const routerDist = path.join(worktreeDir, 'packages', 'router', 'dist', 'index.js');

  if (!existsSync(readyMarker) || !existsSync(coreDist) || !existsSync(routerDist)) {
    const commitExists = (() => {
      try {
        execFileSync('git', ['rev-parse', '--verify', `${GOLDEN_ORACLE_COMMIT}^{commit}`], {
          cwd: repoRoot,
          stdio: 'pipe',
        });
        return true;
      } catch {
        try {
          execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', GOLDEN_ORACLE_COMMIT], {
            cwd: repoRoot,
            stdio: 'pipe',
          });
          execFileSync('git', ['rev-parse', '--verify', `${GOLDEN_ORACLE_COMMIT}^{commit}`], {
            cwd: repoRoot,
            stdio: 'pipe',
          });
          return true;
        } catch {
          return false;
        }
      }
    })();

    if (!commitExists) {
      throw new Error(
        `Golden oracle commit ${GOLDEN_ORACLE_COMMIT} is missing in local git history; cannot construct reference built dist.`
      );
    }

    if (existsSync(worktreeDir)) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', worktreeDir], {
          cwd: repoRoot,
          stdio: 'pipe',
        });
      } catch {
        rmSync(worktreeDir, { recursive: true, force: true });
      }
    }

    execFileSync('git', ['worktree', 'add', '--detach', '--force', worktreeDir, GOLDEN_ORACLE_COMMIT], {
      cwd: repoRoot,
      stdio: 'pipe',
    });

    const nmDir = path.join(worktreeDir, 'node_modules');
    const nrScopeDir = path.join(nmDir, '@nextrush');
    mkdirSync(nrScopeDir, { recursive: true });

    for (const pkg of GOLDEN_PACKAGES) {
      const linkPath = path.join(nrScopeDir, pkg);
      if (!existsSync(linkPath)) {
        symlinkSync(path.join(worktreeDir, 'packages', pkg), linkPath);
      }
    }

    for (const toolPkg of ['@types', '.pnpm']) {
      const srcTool = path.join(repoRoot, 'node_modules', toolPkg);
      const dstTool = path.join(nmDir, toolPkg);
      if (existsSync(srcTool) && !existsSync(dstTool)) {
        symlinkSync(srcTool, dstTool);
      }
    }

    for (const pkg of GOLDEN_PACKAGES) {
      const pkgDir = path.join(worktreeDir, 'packages', pkg);
      const pkgNm = path.join(pkgDir, 'node_modules');
      mkdirSync(pkgNm, { recursive: true });
      const pkgScopeLink = path.join(pkgNm, '@nextrush');
      if (!existsSync(pkgScopeLink)) {
        symlinkSync(nrScopeDir, pkgScopeLink);
      }
      for (const devPkg of ['@types', 'tsdown']) {
        const srcDev = path.join(repoRoot, 'packages', pkg, 'node_modules', devPkg);
        const dstDev = path.join(pkgNm, devPkg);
        if (existsSync(srcDev) && !existsSync(dstDev)) {
          symlinkSync(srcDev, dstDev);
        }
      }
      const tsdownBin = path.join(repoRoot, 'packages', pkg, 'node_modules', '.bin', 'tsdown');
      execFileSync(tsdownBin, [], {
        cwd: pkgDir,
        stdio: 'pipe',
      });
    }

    execFileSync('touch', [readyMarker], { stdio: 'pipe' });
  }

  return { coreDist, routerDist };
}

interface GoldenNamespacePaths {
  readonly coreDist: string;
  readonly routerDist: string;
}

type Op =
  | { readonly kind: 'use'; readonly name: string; readonly blockHeader?: string }
  | {
      readonly kind: 'baked-mount';
      readonly prefixes: readonly string[];
      readonly nested: boolean;
    }
  | {
      readonly kind: 'unbaked-mount';
      readonly prefix: string;
      readonly caseSensitive: boolean;
      readonly strict: boolean;
    }
  | { readonly kind: 'error-handler'; readonly marker: string };

const PREFIX_POOL = ['/public', '/admin', '/internal', '/v1/users', '/files'] as const;

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('use' as const),
    name: fc.constantFrom('traceA', 'guardAuth', 'traceB', 'auditPost'),
    blockHeader: fc.option(fc.constant('x-auth'), { nil: undefined }),
  }),
  fc.record({
    kind: fc.constant('baked-mount' as const),
    prefixes: fc.subarray([...PREFIX_POOL], { minLength: 1, maxLength: 2 }),
    nested: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('unbaked-mount' as const),
    prefix: fc.constantFrom('/Strict', '/CaseApi'),
    caseSensitive: fc.boolean(),
    strict: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('error-handler' as const),
    marker: fc.constantFrom('errHandlerV1', 'errHandlerV2'),
  })
);

function buildAppFromOps(
  ns: GoldenNamespace,
  ops: readonly Op[],
  stageTrace: string[],
  parentPrefix = ''
) {
  const app = ns.createApp({
    router: ns.createRouter(parentPrefix ? { prefix: parentPrefix, caseSensitive: false } : { caseSensitive: false }),
  });

  let nextMountTag = 0;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    if (op.kind === 'use') {
      const mw: Middleware = async (ctx, next) => {
        stageTrace.push(`mw:${i}:${op.name}:enter:${ctx.path}`);
        if (op.blockHeader && !ctx.get(op.blockHeader)) {
          ctx.status = 401;
          ctx.json({ blockedBy: op.name, seenPath: ctx.path }, 401);
          return;
        }
        await next();
        stageTrace.push(`mw:${i}:${op.name}:exit:${ctx.path}`);
      };
      app.use(mw);
      continue;
    }

    if (op.kind === 'error-handler') {
      app.setErrorHandler((err, ctx) => {
        stageTrace.push(`err:${i}:${op.marker}:${ctx.path}`);
        ctx.json(
          {
            handledBy: op.marker,
            message: err instanceof Error ? err.message : String(err),
            pathAtError: ctx.path,
          },
          500
        );
      });
      continue;
    }

    if (op.kind === 'baked-mount') {
      const mountTag = `m${nextMountTag++}`;
      const child = ns.createRouter({ caseSensitive: false });
      child.get(`/${mountTag}/ping`, (ctx) => {
        stageTrace.push(`handler:baked:${i}:ping:${ctx.path}`);
        ctx.json({
          kind: 'baked',
          mountIdx: i,
          path: ctx.path,
          originalPath: ctx.originalPath,
        });
      });
      child.get(`/${mountTag}/items/:id`, (ctx) => {
        stageTrace.push(`handler:baked:${i}:item:${ctx.path}`);
        ctx.json({
          kind: 'baked-param',
          id: ctx.params.id,
          path: ctx.path,
          originalPath: ctx.originalPath,
        });
      });
      child.get(`/${mountTag}/boom`, () => {
        stageTrace.push(`handler:baked:${i}:boom`);
        throw new Error(`boom-${i}`);
      });
      child.get(`/${mountTag}/files/*`, (ctx) => {
        stageTrace.push(`handler:baked:${i}:wild:${ctx.path}`);
        ctx.json({
          kind: 'baked-wild',
          path: ctx.path,
          originalPath: ctx.originalPath,
        });
      });

      if (op.nested) {
        const grandChild = ns.createRouter({ caseSensitive: false });
        grandChild.get(`/${mountTag}/leaf`, (ctx) => {
          stageTrace.push(`handler:nested:${i}:leaf:${ctx.path}`);
          ctx.json({
            kind: 'nested-leaf',
            mountIdx: i,
            path: ctx.path,
            originalPath: ctx.originalPath,
          });
        });
        child.mount('/deep', grandChild);
      }

      const mountArg = op.prefixes.length === 1 ? op.prefixes[0]! : [...op.prefixes];
      app.route(mountArg, child);
      continue;
    }

    const strictChild = ns.createRouter({
      caseSensitive: op.caseSensitive,
      strict: op.strict,
    });
    const unbakedTag = `u${nextMountTag++}`;
    strictChild.get(`/${unbakedTag}/CaseItem`, (ctx) => {
      stageTrace.push(`handler:unbaked:${i}:CaseItem:${ctx.path}`);
      ctx.json({
        kind: 'unbaked',
        mountIdx: i,
        path: ctx.path,
        originalPath: ctx.originalPath,
      });
    });
    strictChild.get(`/${unbakedTag}/trail/`, (ctx) => {
      stageTrace.push(`handler:unbaked:${i}:trailing:${ctx.path}`);
      ctx.json({
        kind: 'unbaked-trailing',
        mountIdx: i,
        path: ctx.path,
        originalPath: ctx.originalPath,
      });
    });
    strictChild.get(`/${unbakedTag}/boom`, () => {
      stageTrace.push(`handler:unbaked:${i}:boom`);
      throw new Error(`unbaked-boom-${i}`);
    });
    app.route(op.prefix, strictChild);
  }

  app.get('/root-ok', (ctx) => {
    stageTrace.push(`handler:root:ok:${ctx.path}`);
    ctx.json({ root: true, path: ctx.path, originalPath: ctx.originalPath });
  });
  app.get('/root-boom', () => {
    stageTrace.push('handler:root:boom');
    throw new Error('root-boom');
  });

  return app;
}

async function runSnapshot(
  app: ReturnType<typeof createApp>,
  reqUrl: string,
  method: string,
  headers: Record<string, string>,
  stageTrace: string[]
): Promise<ParityResponseSnapshot> {
  stageTrace.length = 0;
  const res = await appFetch(app, new Request(reqUrl, { method, headers }));
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return {
    status: res.status,
    allow: res.headers.get('allow'),
    xTrace: res.headers.get('x-trace'),
    body,
    stageTrace: [...stageTrace],
  };
}

function assertParitySnapshot(
  candidate: { status: number; allow: string | null; xTrace: string | null; body: unknown; stageTrace: readonly string[] },
  golden: { status: number; allow: string | null; xTrace: string | null; body: unknown; stageTrace: readonly string[] }
): void {
  const isDefault405Upgrade = golden.status === 404 && candidate.status === 405;
  if (isDefault405Upgrade) {
    expect(candidate.allow).toBeTruthy();
  } else {
    expect(candidate.status).toBe(golden.status);
    expect(candidate.allow).toBe(golden.allow);
  }
  expect(candidate.xTrace).toBe(golden.xTrace);
  // Pre-#94 golden dist folded ctx.path only at route match, so pre-route trace
  // entries and unbaked-mount originalPath differed in casing.
  expect(candidate.stageTrace.map((s) => s.toLowerCase().replace(/\/+$/, ''))).toEqual(
    golden.stageTrace.map((s) => s.toLowerCase().replace(/\/+$/, ''))
  );
  if (
    candidate.body !== null &&
    typeof candidate.body === 'object' &&
    golden.body !== null &&
    typeof golden.body === 'object'
  ) {
    const cBody = { ...(candidate.body as Record<string, unknown>) };
    const gBody = { ...(golden.body as Record<string, unknown>) };
    if (
      isDefault405Upgrade &&
      cBody.schema === 'nextrush.error.v1' &&
      gBody.schema === 'nextrush.error.v1' &&
      gBody.code === 'NOT_FOUND'
    ) {
      expect(cBody.status).toBe(405);
      expect(cBody.code).toBe('METHOD_NOT_ALLOWED');
      expect(cBody.message).toBe('Method Not Allowed');
      return;
    }
    if (
      cBody.schema === 'nextrush.error.v1' &&
      Object.keys(gBody).length === 1 &&
      typeof gBody.error === 'string'
    ) {
      expect(cBody.status).toBe(candidate.status);
      if (isDefault405Upgrade) {
        expect(cBody.code).toBe('METHOD_NOT_ALLOWED');
        expect(cBody.message).toBe('Method Not Allowed');
      } else {
        expect(cBody.message).toBe(gBody.error);
      }
      return;
    }
    if (typeof cBody.originalPath === 'string' && typeof gBody.originalPath === 'string') {
      delete cBody.originalPath;
      delete gBody.originalPath;
    }
    if (typeof cBody.path === 'string' && typeof gBody.path === 'string') {
      expect(cBody.path.toLowerCase()).toBe(gBody.path.toLowerCase());
      delete cBody.path;
      delete gBody.path;
    }
    if (typeof cBody.seenPath === 'string' && typeof gBody.seenPath === 'string') {
      expect(cBody.seenPath.toLowerCase().replace(/\/+$/, '')).toBe(
        gBody.seenPath.toLowerCase().replace(/\/+$/, '')
      );
      delete cBody.seenPath;
      delete gBody.seenPath;
    }
    if (typeof cBody.pathAtError === 'string' && typeof gBody.pathAtError === 'string') {
      expect(cBody.pathAtError.toLowerCase().replace(/\/+$/, '')).toBe(
        gBody.pathAtError.toLowerCase().replace(/\/+$/, '')
      );
      delete cBody.pathAtError;
      delete gBody.pathAtError;
    }
    expect(cBody).toEqual(gBody);
  } else {
    expect(candidate.body).toEqual(golden.body);
  }
}

describe('pipeline segment dispatch parity against origin/main golden built dist', () => {
  let golden: GoldenNamespace;
  let candidate: GoldenNamespace;

  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    const { coreDist, routerDist } = ensureGoldenDist(repoRoot);
    const localRouterDist = path.join(repoRoot, 'packages', 'router', 'dist', 'index.js');
    if (!existsSync(localRouterDist)) {
      throw new Error('Missing packages/router/dist/index.js; run `pnpm --filter @nextrush/router build` first.');
    }
    const [goldenCoreMod, goldenRouterMod, candidateRouterMod] = await Promise.all([
      import(pathToFileURL(coreDist).href) as Promise<{ createApp: GoldenNamespace['createApp'] }>,
      import(pathToFileURL(routerDist).href) as Promise<{ createRouter: GoldenNamespace['createRouter'] }>,
      import(pathToFileURL(localRouterDist).href) as Promise<{ createRouter: GoldenNamespace['createRouter'] }>,
    ]);
    golden = {
      createApp: goldenCoreMod.createApp,
      createRouter: goldenRouterMod.createRouter,
    };
    candidate = {
      createApp: createApp as GoldenNamespace['createApp'],
      createRouter: candidateRouterMod.createRouter,
    };
  }, 60_000);

  it('matches baseline 88794f36 built dist across seeded random interleaved mounts, guards, and error handlers', async () => {
    await fc.assert(
      fc.property(
        fc.array(opArb, { minLength: 1, maxLength: 8 }),
        fc.constantFrom('', '/api'),
        fc.record({
          hasAuth: fc.boolean(),
        }),
        async (ops, parentPrefix, authCfg) => {
          const goldenTrace: string[] = [];
          const candidateTrace: string[] = [];
          const gApp = buildAppFromOps(golden, ops, goldenTrace, parentPrefix);
          const cApp = buildAppFromOps(candidate, ops, candidateTrace, parentPrefix);
          await Promise.all([gApp.ready(), cApp.ready()]);

          const headers: Record<string, string> = authCfg.hasAuth ? { 'x-auth': 'Bearer tok' } : {};
          const probePaths: string[] = [
            `${parentPrefix}/root-ok`,
            `${parentPrefix}/root-boom`,
            `${parentPrefix}/missing-route`,
          ];
          let mountIdx = 0;
          for (const op of ops) {
            if (op.kind === 'baked-mount') {
              const tag = `m${mountIdx++}`;
              const p = op.prefixes[0]!;
              probePaths.push(
                `${parentPrefix}${p}/${tag}/ping`,
                `${parentPrefix}${p}/${tag}/items/42`,
                `${parentPrefix}${p}/${tag}/boom`,
                `${parentPrefix}${p}/${tag}/files/v1..2/report%2F2026.pdf`,
                `${parentPrefix}${p}/deep/${tag}/leaf`
              );
            } else if (op.kind === 'unbaked-mount') {
              const tag = `u${mountIdx++}`;
              probePaths.push(
                `${parentPrefix}${op.prefix}/${tag}/CaseItem`,
                `${parentPrefix}${op.prefix.toLowerCase()}/${tag}/caseitem`,
                `${parentPrefix}${op.prefix}/${tag}/trail`,
                `${parentPrefix}${op.prefix}/${tag}/trail/`,
                `${parentPrefix}${op.prefix}/${tag}/boom`
              );
            }
          }

          for (const pathname of probePaths) {
            const url = `http://localhost${pathname}`;
            const gGet = await runSnapshot(gApp, url, 'GET', headers, goldenTrace);
            const cGet = await runSnapshot(cApp, url, 'GET', headers, candidateTrace);
            assertParitySnapshot(cGet, gGet);

            const gPost = await runSnapshot(gApp, url, 'POST', headers, goldenTrace);
            const cPost = await runSnapshot(cApp, url, 'POST', headers, candidateTrace);
            assertParitySnapshot(cPost, gPost);
          }

          await Promise.all([gApp.close(), cApp.close()]);
        }
      ),
      { seed: PIPELINE_PARITY_SEEDS.interleavedMountsAndGuards, numRuns: 25 }
    );
  }, 60_000);

  it('matches baseline 88794f36 built dist on option-differing sub-routers and hostile traversal / encoding requests', async () => {
    await fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom(
          '/files/m0/files/../admin/secret',
          '/files/m0/files/%2e%2e/admin/secret',
          '/files/m0/files/.%2e/admin/secret',
          '/%2e/admin/secret',
          '/files/m0/files/v1..2/ok%2Ffile',
          '/Strict/u1/CaseItem',
          '/strict/u1/caseitem',
          '/Strict/u1/trail',
          '/Strict/u1/trail/'
        ),
        async (caseSensitive, strict, pathname) => {
          const ops: Op[] = [
            { kind: 'use', name: 'preAuth', blockHeader: 'x-auth' },
            { kind: 'baked-mount', prefixes: ['/admin', '/files'], nested: false },
            { kind: 'unbaked-mount', prefix: '/Strict', caseSensitive, strict },
          ];
          const goldenTrace: string[] = [];
          const candidateTrace: string[] = [];
          const gApp = buildAppFromOps(golden, ops, goldenTrace);
          const cApp = buildAppFromOps(candidate, ops, candidateTrace);
          await Promise.all([gApp.ready(), cApp.ready()]);

          const headers = { 'x-auth': 'Bearer ok' };
          const gSnap = await runSnapshot(gApp, `http://localhost${pathname}`, 'GET', headers, goldenTrace);
          const cSnap = await runSnapshot(cApp, `http://localhost${pathname}`, 'GET', headers, candidateTrace);
          assertParitySnapshot(cSnap, gSnap);

          await Promise.all([gApp.close(), cApp.close()]);
        }
      ),
      { seed: PIPELINE_PARITY_SEEDS.optionDifferingSubRouters, numRuns: 30 }
    );
  }, 60_000);

  it('matches baseline 88794f36 built dist under concurrent double-next attempts and mount error unwinding', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), async (concurrency) => {
        const makeConcurrentApp = (ns: GoldenNamespace, trace: string[]) => {
          const app = ns.createApp({ router: ns.createRouter() });
          app.use(async (ctx, next) => {
            trace.push(`outer:before:${ctx.path}`);
            await next();
            if (ctx.query.double === '1') {
              await expect(next()).rejects.toThrow();
            }
            trace.push(`outer:after:${ctx.path}`);
          });
          const sub = ns.createRouter({ caseSensitive: true });
          sub.get('/Ok', async (ctx) => {
            await Promise.resolve();
            trace.push(`sub:ok:${ctx.path}`);
            ctx.json({ path: ctx.path, originalPath: ctx.originalPath });
          });
          sub.get('/Fail', () => {
            trace.push('sub:fail');
            throw new Error('sub-fail');
          });
          app.route('/Mount', sub);
          app.setErrorHandler((err, ctx) => {
            trace.push(`err:${ctx.path}`);
            ctx.json({ error: (err as Error).message, path: ctx.path }, 500);
          });
          return app;
        };

        const gTrace: string[] = [];
        const cTrace: string[] = [];
        const gApp = makeConcurrentApp(golden, gTrace);
        const cApp = makeConcurrentApp(candidate, cTrace);
        await Promise.all([gApp.ready(), cApp.ready()]);

        const urls = Array.from({ length: concurrency }, (_, idx) =>
          idx % 2 === 0 ? 'http://localhost/Mount/Ok?double=1' : 'http://localhost/Mount/Fail'
        );

        const gResults = await Promise.all(
          urls.map(async (u) => ({
            status: (await appFetch(gApp, new Request(u))).status,
          }))
        );
        const cResults = await Promise.all(
          urls.map(async (u) => ({
            status: (await appFetch(cApp, new Request(u))).status,
          }))
        );
        expect(cResults).toEqual(gResults);

        const gSerial = await runSnapshot(gApp, 'http://localhost/Mount/Ok?double=1', 'GET', {}, gTrace);
        const cSerial = await runSnapshot(cApp, 'http://localhost/Mount/Ok?double=1', 'GET', {}, cTrace);
        assertParitySnapshot(cSerial, gSerial);

        const gFail = await runSnapshot(gApp, 'http://localhost/Mount/Fail', 'GET', {}, gTrace);
        const cFail = await runSnapshot(cApp, 'http://localhost/Mount/Fail', 'GET', {}, cTrace);
        assertParitySnapshot(cFail, gFail);

        await Promise.all([gApp.close(), cApp.close()]);
      }),
      { seed: PIPELINE_PARITY_SEEDS.concurrentDoubleNextAndThrows, numRuns: 10 }
    );
  }, 60_000);
});
