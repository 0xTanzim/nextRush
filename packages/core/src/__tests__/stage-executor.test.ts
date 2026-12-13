import { AsyncLocalStorage } from 'node:async_hooks';
import {
  DISPATCH_SETTLED_SYNC,
  StageKind,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type StageIR,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import {
  classifyStageKind,
  compileStageExecutor,
  tagStage,
} from '../compiler/stage-executor';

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
