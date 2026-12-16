import { AsyncLocalStorage } from 'node:async_hooks';
import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type StageIR,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { SKIP_ON_BODYLESS } from '@nextrush/types';
import { compileApp, type CompilableApplication } from '../compiler/compile-app';
import {
  classifyStageKind,
  compileStageExecutor,
  composePipeline,
  tagStage,
} from '@nextrush/types/executor';

function createMockCtx(method = 'GET', path = '/test'): Context {
  const headers = new Map<string, string>();
  let nextFn: (() => Promise<void>) | undefined;
  const ctx: Record<string, unknown> = {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    set(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
    getHeader(k: string) {
      return headers.get(k.toLowerCase());
    },
    send(body: unknown) {
      ctx['body'] = body;
      ctx['responded'] = true;
    },
    json(body: unknown) {
      ctx['body'] = body;
      ctx['responded'] = true;
    },
    setNext(fn: () => Promise<void>) {
      nextFn = fn;
    },
    next() {
      return nextFn ? nextFn() : Promise.resolve();
    },
  };
  return ctx as unknown as Context;
}

describe('M-01b — Unified Stage Executor & conservative HAS_ONION_WRAPPER classification', () => {
  it('classifies all untagged middleware conservatively as ONION regardless of function shape', () => {
    const oneArg: Middleware = (ctx) => ctx.next();
    const defaultArg: Middleware = (_ctx, next = () => Promise.resolve()) => next();
    const restArg: Middleware = (...args) => args[1]!();
    function rawFn(_ctx: Context, next?: () => Promise<void>): Promise<void> {
      return next ? next() : Promise.resolve();
    }
    const boundFn = rawFn.bind(null) as Middleware;

    expect(classifyStageKind(oneArg)).toBe(StageKind.ONION);
    expect(classifyStageKind(defaultArg)).toBe(StageKind.ONION);
    expect(classifyStageKind(restArg)).toBe(StageKind.ONION);
    expect(classifyStageKind(boundFn)).toBe(StageKind.ONION);

    const taggedGuard = tagStage((_ctx: Context) => {}, StageKind.GUARD);
    expect(classifyStageKind(taggedGuard)).toBe(StageKind.GUARD);
  });

  it('preserves AsyncLocalStorage context across onion middleware and async handler', async () => {
    const als = new AsyncLocalStorage<string>();
    const trace: string[] = [];

    const alsMw: Middleware = (_ctx, next) =>
      als.run('req-123', async () => {
        trace.push(`before:${als.getStore()}`);
        await next?.();
        trace.push(`after:${als.getStore()}`);
      });

    const stages: StageIR[] = [
      { kind: classifyStageKind(alsMw), name: 'alsMw', fn: alsMw },
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: async (ctx) => {
          await Promise.resolve();
          trace.push(`handler:${als.getStore()}`);
          ctx.send(als.getStore() ?? 'missing');
        },
      },
    ];

    const exec = compileStageExecutor(stages, { warnDoubleResponse: false });
    const ctx = createMockCtx();
    await exec(ctx);

    expect(trace).toEqual(['before:req-123', 'handler:req-123', 'after:req-123']);
    expect(ctx.body).toBe('req-123');
  });

  it('executes 1-arg ctx.next(), default-arg, rest-arg, and bound middleware in exact onion order', async () => {
    const trace: string[] = [];
    const oneArg: Middleware = async (ctx) => {
      trace.push('1-before');
      await ctx.next();
      trace.push('1-after');
    };
    const defaultArg: Middleware = async (_ctx, next = () => Promise.resolve()) => {
      trace.push('2-before');
      await next();
      trace.push('2-after');
    };
    const restArg: Middleware = async (...args) => {
      trace.push('3-before');
      await args[1]!();
      trace.push('3-after');
    };
    function boundBase(this: { tag: string }, _ctx: Context, next?: () => Promise<void>) {
      trace.push(`${this.tag}-before`);
      return Promise.resolve(next?.()).then(() => {
        trace.push(`${this.tag}-after`);
      });
    }
    const bound = boundBase.bind({ tag: '4' }) as Middleware;

    const stages: StageIR[] = [
      { kind: StageKind.ONION, name: 'oneArg', fn: oneArg },
      { kind: StageKind.ONION, name: 'defaultArg', fn: defaultArg },
      { kind: StageKind.ONION, name: 'restArg', fn: restArg },
      { kind: StageKind.ONION, name: 'bound', fn: bound },
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: (ctx) => {
          trace.push('handler');
          ctx.send('ok');
        },
      },
    ];

    const exec = compileStageExecutor(stages, { warnDoubleResponse: false });
    const ctx = createMockCtx();
    await exec(ctx);

    expect(trace).toEqual([
      '1-before',
      '2-before',
      '3-before',
      '4-before',
      'handler',
      '4-after',
      '3-after',
      '2-after',
      '1-after',
    ]);
    expect(ctx.body).toBe('ok');
  });

  it('runs tagged direct stages in a flat zero-next() loop and marks DISPATCH_SETTLED_SYNC when synchronous', async () => {
    const trace: string[] = [];
    const guard = tagStage((ctx: Context) => {
      trace.push('guard');
      ctx.state['auth'] = true;
    }, StageKind.GUARD);
    const validate = tagStage((_ctx: Context) => {
      trace.push('validate');
    }, StageKind.VALIDATE);
    const after = tagStage((_ctx: Context) => {
      trace.push('after');
    }, StageKind.AFTER);

    const stages: StageIR[] = [
      { kind: StageKind.GUARD, name: 'guard', fn: guard },
      { kind: StageKind.VALIDATE, name: 'validate', fn: validate },
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: (ctx) => {
          trace.push('handler');
          ctx.send('direct-ok');
        },
      },
      { kind: StageKind.AFTER, name: 'after', fn: after },
    ];

    const exec = compileStageExecutor(stages, { warnDoubleResponse: false });
    const ctx = createMockCtx();
    await exec(ctx);

    expect(trace).toEqual(['guard', 'validate', 'handler', 'after']);
    expect(ctx.body).toBe('direct-ok');
    expect((ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('short-circuits direct pipeline when a guard responds before handler, while skipping body stages on bodyless requests', async () => {
    const trace: string[] = [];
    const bodyStage = tagStage((_ctx: Context) => {
      trace.push('body');
    }, StageKind.BODY);
    const guard = tagStage((ctx: Context) => {
      trace.push('guard-deny');
      ctx.status = 401;
      ctx.send('unauthorized');
    }, StageKind.GUARD);

    const stages: StageIR[] = [
      { kind: StageKind.BODY, name: 'body', fn: bodyStage, skipOnBodyless: true },
      { kind: StageKind.GUARD, name: 'guard', fn: guard },
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: (ctx) => {
          trace.push('handler');
          ctx.send('should-not-run');
        },
      },
    ];

    const bodylessExec = compileStageExecutor(stages, {
      warnDoubleResponse: false,
      isBodyless: true,
    });
    const ctx = createMockCtx('GET');
    await bodylessExec(ctx);

    expect(trace).toEqual(['guard-deny']);
    expect(ctx.status).toBe(401);
    expect(ctx.body).toBe('unauthorized');
  });

  it('app.compile() returns a sealed CompiledApp artifact with ir, execute, and handleError', async () => {
    const app = createApp();
    app.use(async (ctx, next) => {
      ctx.set('x-powered', 'ir');
      await next?.();
    });
    await app.ready();

    const compiled = app.compile();
    expect(compiled.ir.isProduction).toBe(false);
    expect(compiled.ir.fallbackStages.length).toBe(1);
    expect(compiled.hasGlobalFallback).toBe(true);
    expect(app.compile()).toBe(compiled);
  });
});

describe('Phase 0a — Sync direct lane, mountPrefix restore, compile-time bodyless, and runnerManagedErrors', () => {
  it('single-stage sync handler returns RESOLVED_PROMISE identity, sets DISPATCH_SETTLED_SYNC, seals next(), and wraps sync throws into rejected promises', async () => {
    let seenNextResult: unknown;
    const syncExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'syncHandler',
          fn: (ctx) => {
            seenNextResult = ctx.next();
            ctx.json({ sync: true });
          },
        },
      ],
      { warnDoubleResponse: false }
    );

    const ctx = createMockCtx('GET', '/sync') as Context & DispatchMarkerCarrier;
    const ret = syncExec(ctx);
    expect(ret).toBe(RESOLVED_PROMISE);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
    expect(seenNextResult).toBe(RESOLVED_PROMISE);
    await expect(ctx.next()).rejects.toThrow('next() called multiple times');

    const boom = new Error('sync boom');
    const throwExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'syncThrow',
          fn: () => {
            throw boom;
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    const throwCtx = createMockCtx('GET', '/throw');
    const throwPromise = throwExec(throwCtx);
    await expect(throwPromise).rejects.toBe(boom);
    await expect(throwCtx.next()).rejects.toThrow('next() called multiple times');
  });

  it('strips mountPrefix and restores ctx.path across sync return, sync throw, async resolution, and async rejection', async () => {
    const syncHandler = (ctx: Context) => {
      expect(ctx.path).toBe('/orders/99');
      expect(ctx.originalPath).toBe('/API/V1/orders/99');
      ctx.json({ seenPath: ctx.path });
    };
    const syncExec = compileStageExecutor(
      [{ kind: StageKind.HANDLER, name: 'syncMount', fn: syncHandler }],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const syncCtx = createMockCtx('GET', '/API/V1/orders/99');
    const syncRet = syncExec(syncCtx) as Promise<void>;
    expect(syncRet).toBe(RESOLVED_PROMISE);
    expect(syncCtx.path).toBe('/API/V1/orders/99');
    expect(syncCtx.body).toEqual({ seenPath: '/orders/99' });

    const syncBoom = new Error('sync mount boom');
    const syncThrowExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'syncThrowMount',
          fn: (ctx) => {
            expect(ctx.path).toBe('/orders/99');
            throw syncBoom;
          },
        },
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const syncThrowCtx = createMockCtx('GET', '/api/v1/orders/99');
    await expect(syncThrowExec(syncThrowCtx)).rejects.toBe(syncBoom);
    expect(syncThrowCtx.path).toBe('/api/v1/orders/99');

    const asyncExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'asyncMount',
          fn: async (ctx) => {
            expect(ctx.path).toBe('/orders/99');
            await Promise.resolve();
            ctx.json({ seenPath: ctx.path });
          },
        },
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const asyncCtx = createMockCtx('GET', '/api/v1/orders/99');
    await asyncExec(asyncCtx);
    expect(asyncCtx.path).toBe('/api/v1/orders/99');
    expect(asyncCtx.body).toEqual({ seenPath: '/orders/99' });

    const asyncBoom = new Error('async mount boom');
    const asyncRejectExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'asyncRejectMount',
          fn: async (ctx) => {
            expect(ctx.path).toBe('/orders/99');
            await Promise.resolve();
            throw asyncBoom;
          },
        },
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const asyncRejectCtx = createMockCtx('GET', '/api/v1/orders/99');
    await expect(asyncRejectExec(asyncRejectCtx)).rejects.toBe(asyncBoom);
    expect(asyncRejectCtx.path).toBe('/api/v1/orders/99');
  });

  it('resolves isBodyless at compile time from fixed route.method and skips attachError when runnerManagedErrors is true', async () => {
    const trace: string[] = [];
    const bodyMw = Object.assign(
      (_ctx: Context, next: () => Promise<void>) => {
        trace.push('body');
        return next();
      },
      { [SKIP_ON_BODYLESS]: true }
    ) as Middleware;

    const headRoute: CompiledRouteIR = {
      id: 2,
      method: 'HEAD',
      pattern: '/items',
      staticSegments: ['items'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET, HEAD, POST',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'route-first-lean',
      stages: [{ kind: StageKind.HANDLER, name: 'head', fn: () => { trace.push('head'); } }],
      handler: () => {},
      autoHead: true,
    };

    const failBoom = new Error('unhandled async fail');
    const postFailRoute: CompiledRouteIR = {
      id: 3,
      method: 'POST',
      pattern: '/fail',
      staticSegments: ['fail'],
      params: [],
      isWildcard: false,
      allowHeader: 'POST',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-onion',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'fail',
          fn: async () => {
            await Promise.resolve();
            throw failBoom;
          },
        },
      ],
      handler: async () => {},
      autoHead: false,
    };

    const fakeRouter = {
      compileRoutes: () => [headRoute, postFailRoute],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal() {
        return fakeRouter;
      },
    };

    const app = createApp({ router: fakeRouter as never });
    app.use(bodyMw);
    await app.ready();

    const compiledWithRunner = compileApp(app as unknown as CompilableApplication, {
      runnerManagedErrors: true,
    });
    const compiledHead = compiledWithRunner.ir.routes.find((r) => r.id === 2)!;
    const compiledPost = compiledWithRunner.ir.routes.find((r) => r.id === 3)!;

    await compiledWithRunner.executeRoute(compiledHead, createMockCtx('POST', '/items'));
    expect(trace).toEqual(['head']);

    const failCtx = createMockCtx('POST', '/fail');
    await expect(compiledWithRunner.executeRoute(compiledPost, failCtx)).rejects.toBe(failBoom);
    expect(failCtx.responded).toBe(false);
  });

  it('executes trailing AFTER stages and suppresses HANDLER when GUARD responds inside a hasOnion pipeline', async () => {
    const events: string[] = [];
    const stages: StageIR[] = [
      {
        kind: StageKind.ONION,
        name: 'onion',
        fn: async (_ctx, next) => {
          events.push('onion-pre');
          await next();
          events.push('onion-post');
        },
      },
      {
        kind: StageKind.GUARD,
        name: 'guard',
        fn: tagStage((ctx: Context) => {
          events.push('guard-403');
          ctx.status = 403;
          ctx.body = 'denied';
          (ctx as { responded: boolean }).responded = true;
        }, StageKind.GUARD),
      },
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: (ctx) => {
          events.push('handler');
          ctx.status = 200;
          ctx.body = 'secret';
        },
      },
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: tagStage(() => {
          events.push('after');
        }, StageKind.AFTER),
      },
    ];

    const exec = compileStageExecutor(stages, { warnDoubleResponse: false });
    const ctx = createMockCtx('GET', '/guarded');
    await exec(ctx);
    expect(ctx.status).toBe(403);
    expect(ctx.body).toBe('denied');
    expect(events).toEqual(['onion-pre', 'guard-403', 'after', 'onion-post']);

    const allowEvents: string[] = [];
    const allowExec = compileStageExecutor(
      [
        stages[0]!,
        {
          kind: StageKind.GUARD,
          name: 'allow-guard',
          fn: tagStage(() => {
            allowEvents.push('allow-guard');
          }, StageKind.GUARD),
        },
        {
          kind: StageKind.HANDLER,
          name: 'allow-handler',
          fn: (c: Context) => {
            allowEvents.push('handler');
            c.status = 200;
            c.body = 'ok';
          },
        },
        {
          kind: StageKind.AFTER,
          name: 'allow-after',
          fn: tagStage(() => {
            allowEvents.push('after');
          }, StageKind.AFTER),
        },
      ].map((s, idx) =>
        idx === 0
          ? {
              ...s,
              fn: async (_c: Context, next: () => Promise<void>) => {
                allowEvents.push('onion-pre');
                await next();
                allowEvents.push('onion-post');
              },
            }
          : s
      ),
      { warnDoubleResponse: false }
    );
    const okCtx = createMockCtx('GET', '/allowed');
    await allowExec(okCtx);
    expect(okCtx.status).toBe(200);
    expect(allowEvents).toEqual(['onion-pre', 'allow-guard', 'handler', 'after', 'onion-post']);
  });

  it('rejects a hostile thenable returned from a direct stage without running the handler', async () => {
    let handlerCalls = 0;
    const hostile = {
      get then(): unknown {
        throw new Error('then getter boom');
      },
    };
    const exec = compileStageExecutor(
      [
        { kind: StageKind.FILTER, name: 'guard', fn: (() => hostile) as never },
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: () => {
            handlerCalls++;
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    await expect(exec(createMockCtx())).rejects.toThrow('then getter boom');
    expect(handlerCalls).toBe(0);
  });

  it('keeps ctx.next() inside a direct stage from reaching the outer pipeline', async () => {
    const calls: string[] = [];
    const slotExec = compileStageExecutor(
      [
        {
          kind: StageKind.FILTER,
          name: 'guard',
          fn: (async (ctx: Context) => {
            calls.push('guard');
            await ctx.next();
            calls.push('guard-after');
          }) as never,
        },
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: () => {
            calls.push('handler');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    const downstream: Middleware = async () => {
      calls.push('downstream');
    };
    const pipeline = composePipeline([slotExec, downstream], false, false);
    await pipeline(createMockCtx());
    expect(calls).toEqual(['guard', 'guard-after', 'handler']);
  });
});
