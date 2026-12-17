import { describe, expect, it, vi } from 'vitest';
import {
  DISPATCH_SETTLED_SYNC,
  MIDDLEWARE_NAME_KEY,
  SKIP_ON_BODYLESS,
  STAGE_KIND,
  StageKind,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type StageIR,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '../settle.js';
import {
  MULTIPLE_NEXT_MESSAGE,
  appendStagesWithAfter,
  classifyStageKind,
  compileSlotWithPrefix,
  compileStageExecutor,
  compose,
  composePipeline,
  flattenMiddleware,
  isMiddleware,
  rejectMultipleNext,
  rejectSyncError,
  resetRouteMiss404,
  stageToMiddleware,
  tagStage,
  toStageIR,
  wrapMountedExecutor,
} from '../executor.js';

function createCtx(method = 'GET', path = '/test'): Context {
  const headers = new Map<string, string>();
  let nextFn: (() => Promise<void>) | undefined;
  const rec: Record<string, unknown> = {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    set(key: string, value: string) {
      headers.set(key.toLowerCase(), value);
    },
    getHeader(key: string) {
      return headers.get(key.toLowerCase());
    },
    send(body: unknown) {
      rec['body'] = body;
      rec['responded'] = true;
    },
    json(body: unknown) {
      rec['body'] = body;
      rec['responded'] = true;
    },
    setNext(fn: () => Promise<void>) {
      nextFn = fn;
    },
    next() {
      return nextFn ? nextFn() : Promise.resolve();
    },
  };
  return rec as unknown as Context;
}

function tracing(label: string, trace: string[]): Middleware {
  return async (_ctx, next) => {
    trace.push(`${label}>`);
    await next();
    trace.push(`<${label}`);
  };
}

function handlerStage(fn: Middleware): StageIR {
  return { kind: StageKind.HANDLER, name: 'handler', fn };
}

function markResponded(ctx: Context): void {
  (ctx as unknown as { responded: boolean }).responded = true;
}

describe('toStageIR', () => {
  it('prefers the registered middleware name, then the function name, then a positional fallback', () => {
    const tagged = tagStage((() => undefined) as unknown as Middleware, StageKind.GUARD);
    (tagged as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY] = 'auth';
    expect(toStageIR(tagged, 4)).toEqual({ kind: StageKind.GUARD, name: 'auth', fn: tagged });

    function namedMiddleware() {}
    expect(toStageIR(namedMiddleware as unknown as Middleware).name).toBe('namedMiddleware');

    expect(toStageIR((() => undefined) as unknown as Middleware, 9).name).toBe('middleware#9');
  });

  it('marks bodyless-skipped middleware on the stage', () => {
    const mw = (() => undefined) as unknown as Middleware;
    (mw as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] = true;
    expect(toStageIR(mw).skipOnBodyless).toBe(true);
    expect(toStageIR((() => undefined) as unknown as Middleware).skipOnBodyless).toBeUndefined();
  });
});

describe('classifyStageKind', () => {
  it('classifies untagged middleware conservatively regardless of function shape', () => {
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
    expect(classifyStageKind(tagStage((_ctx: Context) => undefined, StageKind.GUARD))).toBe(
      StageKind.GUARD
    );

    const invalid = (() => undefined) as unknown as Middleware;
    (invalid as unknown as Record<symbol, unknown>)[STAGE_KIND] = 99;
    expect(classifyStageKind(invalid)).toBe(StageKind.ONION);
  });
});

describe('compose', () => {
  it('rejects non-array and non-function middleware with actionable errors', () => {
    expect(() => compose('nope' as never)).toThrow(TypeError);
    expect(() => compose([1 as never])).toThrow('Middleware must be a function');
  });

  it('runs the outer next and marks settled when no middleware is registered', async () => {
    const outer = vi.fn(() => Promise.resolve());
    await compose([])(createCtx(), outer);
    expect(outer).toHaveBeenCalledTimes(1);

    const ctx = createCtx();
    await compose([])(ctx);
    expect((ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('runs one to four middleware in exact onion order', async () => {
    for (const count of [1, 2, 3, 4]) {
      const trace: string[] = [];
      const stack = Array.from({ length: count }, (_, index) => tracing(String(index), trace));
      await compose(stack)(createCtx());
      expect(trace).toEqual([
        ...Array.from({ length: count }, (_, index) => `${String(index)}>`),
        ...Array.from({ length: count }, (_, index) => `<${String(count - 1 - index)}`),
      ]);
    }
  });

  it('runs five and thirty-two middleware through the cursor runner', async () => {
    for (const count of [5, 32]) {
      const trace: string[] = [];
      const stack = Array.from({ length: count }, (_, index) => tracing(String(index), trace));
      await compose(stack)(createCtx());
      expect(trace.filter((entry) => entry.endsWith('>'))).toHaveLength(count);
      expect(trace.filter((entry) => entry.startsWith('<'))).toHaveLength(count);
    }
  });

  it('rejects a second next() call with the canonical error', async () => {
    const doubleNext: Middleware = async (_ctx, next) => {
      await next();
      await next();
    };
    await expect(compose([doubleNext])(createCtx())).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('converts a synchronous throw into an Error rejection', async () => {
    const throwing: Middleware = () => {
      throw 'boom';
    };
    await expect(compose([throwing])(createCtx())).rejects.toThrow('boom');
  });

  it('warns when middleware calls next after the response was committed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ctx = createCtx();
    markResponded(ctx);
    const mw: Middleware = async (_ctx, next) => {
      await next();
    };
    await compose([mw], { warnDoubleResponse: true })(ctx);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('index 0'));
    warn.mockRestore();
  });

  it('invokes the final middleware without a next callback when the pipeline is terminal', async () => {
    const seen: unknown[] = [];
    const last: Middleware = (_ctx, next) => {
      seen.push(next);
    };
    await composePipeline([last], false, true)(createCtx());
    expect(seen).toEqual([undefined]);

    const chained: unknown[] = [];
    const first: Middleware = async (_ctx, next) => {
      await next();
    };
    const second: Middleware = (_ctx, next) => {
      chained.push(next);
    };
    await composePipeline([first, second], false, true)(createCtx());
    expect(chained).toEqual([undefined]);
  });

  it('runs a five-stage terminal pipeline without a next callback for the last stage', async () => {
    const calls: number[] = [];
    const stack: Middleware[] = Array.from({ length: 5 }, (_, index) => (_ctx, next) => {
      calls.push(index);
      return index === 4 ? undefined : next();
    });
    await composePipeline(stack, false, true)(createCtx());
    expect(calls).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('stageToMiddleware', () => {
  it('returns onion middleware unchanged', () => {
    const mw = (() => undefined) as unknown as Middleware;
    expect(stageToMiddleware({ kind: StageKind.ONION, name: 'mw', fn: mw })).toBe(mw);
  });

  it('skips non-AFTER stages after a committed response and always runs AFTER stages', async () => {
    let beforeCalls = 0;
    let afterCalls = 0;
    const ctx = createCtx();
    markResponded(ctx);

    await stageToMiddleware(
      {
        kind: StageKind.BEFORE,
        name: 'before',
        fn: () => {
          beforeCalls++;
        },
      },
      false
    )(ctx, () => Promise.resolve());
    expect(beforeCalls).toBe(0);

    await stageToMiddleware(
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: () => {
          afterCalls++;
        },
      },
      false
    )(ctx, () => Promise.resolve());
    expect(afterCalls).toBe(1);
  });

  it('forwards to the downstream next when a skipped stage has an AFTER downstream', async () => {
    const downstream = vi.fn(() => Promise.resolve());
    const ctx = createCtx();
    markResponded(ctx);
    await stageToMiddleware(
      { kind: StageKind.BEFORE, name: 'before', fn: () => undefined },
      true
    )(ctx, downstream);
    expect(downstream).toHaveBeenCalledTimes(1);
  });

  it('converts a direct-stage synchronous throw into a rejection', async () => {
    const ctx = createCtx();
    await expect(
      stageToMiddleware({
        kind: StageKind.GUARD,
        name: 'guard',
        fn: () => {
          throw new Error('guard failed');
        },
      })(ctx, () => Promise.resolve())
    ).rejects.toThrow('guard failed');
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });
});

describe('appendStagesWithAfter', () => {
  it('appends after-aware wrappers and reports whether an AFTER stage exists', () => {
    const after: StageIR = { kind: StageKind.AFTER, name: 'after', fn: () => undefined };
    const withAfter: Middleware[] = [];
    expect(appendStagesWithAfter(withAfter, [after])).toBe(true);
    expect(withAfter).toHaveLength(1);

    const before: StageIR = { kind: StageKind.BEFORE, name: 'before', fn: () => undefined };
    const withoutAfter: Middleware[] = [];
    expect(appendStagesWithAfter(withoutAfter, [before])).toBe(false);
    expect(withoutAfter).toHaveLength(1);
    expect(typeof withoutAfter[0]).toBe('function');
  });
});

describe('compileSlotWithPrefix', () => {
  it('returns the slot executor unchanged without pre-stages and composes them otherwise', async () => {
    const slot = vi.fn(() => Promise.resolve());
    expect(compileSlotWithPrefix([], slot, false)).toBe(slot);

    const trace: string[] = [];
    const pre: StageIR = {
      kind: StageKind.BEFORE,
      name: 'pre',
      fn: () => {
        trace.push('pre');
      },
    };
    const wrapped = compileSlotWithPrefix(
      [pre],
      () => {
        trace.push('slot');
        return Promise.resolve();
      },
      false
    );
    await wrapped(createCtx());
    expect(trace).toEqual(['pre', 'slot']);
  });
});

describe('compileStageExecutor', () => {
  it('runs a lone sync handler settled-synchronously and seals its next slot', async () => {
    const ctx = createCtx();
    let seenNextResult: unknown;
    const exec = compileStageExecutor(
      [
        handlerStage((c) => {
          seenNextResult = c.next();
          c.send('ok');
        }),
      ],
      { warnDoubleResponse: false }
    );
    const returned = exec(ctx);
    expect(returned).toBe(RESOLVED_PROMISE);
    await returned;
    expect(seenNextResult).toBe(RESOLVED_PROMISE);
    expect(ctx.responded).toBe(true);
    expect((ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('wraps a synchronous handler throw into a rejected promise', async () => {
    const boom = new Error('handler failed');
    const exec = compileStageExecutor(
      [
        handlerStage(() => {
          throw boom;
        }),
      ],
      { warnDoubleResponse: false }
    );
    const ctx = createCtx();
    await expect(exec(ctx)).rejects.toBe(boom);
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('seals next after an asynchronous handler settles', async () => {
    const ctx = createCtx();
    const exec = compileStageExecutor(
      [
        handlerStage(async (c) => {
          await Promise.resolve();
          c.send('ok');
        }),
      ],
      { warnDoubleResponse: false }
    );
    await exec(ctx);
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('runs tagged direct stages in order and skips the handler when a guard responds', async () => {
    const trace: string[] = [];
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.GUARD,
          name: 'guard',
          fn: (ctx) => {
            trace.push('guard');
            ctx.send('blocked');
          },
        },
        handlerStage(() => {
          trace.push('handler');
        }),
      ],
      { warnDoubleResponse: false }
    );
    await exec(createCtx());
    expect(trace).toEqual(['guard']);
  });

  it('awaits a thenable returned by a direct stage before continuing', async () => {
    const trace: string[] = [];
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.BEFORE,
          name: 'before',
          fn: () => {
            trace.push('before');
            return Promise.resolve();
          },
        },
        handlerStage(() => {
          trace.push('handler');
        }),
      ],
      { warnDoubleResponse: false }
    );
    await exec(createCtx());
    expect(trace).toEqual(['before', 'handler']);
  });

  it('rejects a direct stage whose then accessor throws and does not run the handler', async () => {
    let handlerCalls = 0;
    const hostileStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'hostile',
      fn: (() => ({
        get then(): never {
          throw new Error('hostile then');
        },
      })) as unknown as Middleware,
    };
    const exec = compileStageExecutor(
      [
        hostileStage,
        handlerStage(() => {
          handlerCalls++;
        }),
      ],
      { warnDoubleResponse: false }
    );
    await expect(exec(createCtx())).rejects.toThrow('hostile then');
    expect(handlerCalls).toBe(0);
  });

  it('skips bodyless-tagged stages only when the request method is bodyless', async () => {
    const trace: string[] = [];
    const tagged = (() => {
      trace.push('mw');
    }) as unknown as Middleware;
    (tagged as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] = true;
    const stages: StageIR[] = [
      { kind: StageKind.BEFORE, name: 'mw', fn: tagged, skipOnBodyless: true },
      handlerStage((ctx) => {
        trace.push('handler');
        ctx.send('ok');
      }),
    ];

    await compileStageExecutor(stages, { warnDoubleResponse: false, isBodyless: true })(createCtx('GET'));
    expect(trace).toEqual(['handler']);

    trace.length = 0;
    await compileStageExecutor(stages, { warnDoubleResponse: false, isBodyless: false })(createCtx('POST'));
    expect(trace).toEqual(['mw', 'handler']);
  });

  it('marks settled when every stage is bodyless-skipped', async () => {
    const ctx = createCtx('HEAD');
    const skipped: StageIR = {
      kind: StageKind.BEFORE,
      name: 'skipped',
      fn: () => undefined,
      skipOnBodyless: true,
    };
    await compileStageExecutor([skipped], { warnDoubleResponse: false, isBodyless: true })(ctx);
    expect((ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('runs AFTER stages after a committing handler inside an onion pipeline', async () => {
    const trace: string[] = [];
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.ONION,
          name: 'onion',
          fn: async (_ctx, next) => {
            trace.push('onion>');
            await next();
            trace.push('<onion');
          },
        },
        handlerStage((ctx) => {
          trace.push('handler');
          ctx.send('ok');
        }),
        {
          kind: StageKind.AFTER,
          name: 'after',
          fn: () => {
            trace.push('after');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    await exec(createCtx());
    expect(trace).toEqual(['onion>', 'handler', 'after', '<onion']);
  });

  it('runs AFTER stages after a committing handler on the direct-stage path', async () => {
    const trace: string[] = [];
    const exec = compileStageExecutor(
      [
        handlerStage((ctx) => {
          trace.push('handler');
          ctx.send('ok');
        }),
        {
          kind: StageKind.AFTER,
          name: 'after',
          fn: () => {
            trace.push('after');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    await exec(createCtx());
    expect(trace).toEqual(['handler', 'after']);
  });

  it('strips and restores a case-insensitive mount prefix across sync return, throw, resolution, and rejection', async () => {
    const syncExec = compileStageExecutor(
      [
        handlerStage((ctx) => {
          expect(ctx.path).toBe('/orders/99');
          expect(ctx.originalPath).toBe('/API/V1/orders/99');
          ctx.json({ seenPath: ctx.path });
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const syncCtx = createCtx('GET', '/API/V1/orders/99');
    const syncRet = syncExec(syncCtx) as Promise<void>;
    expect(syncRet).toBe(RESOLVED_PROMISE);
    expect(syncCtx.path).toBe('/API/V1/orders/99');
    expect((syncCtx as { body?: unknown }).body).toEqual({ seenPath: '/orders/99' });

    const syncBoom = new Error('sync mount boom');
    const syncThrowExec = compileStageExecutor(
      [
        handlerStage((ctx) => {
          expect(ctx.path).toBe('/orders/99');
          throw syncBoom;
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const syncThrowCtx = createCtx('GET', '/api/v1/orders/99');
    await expect(syncThrowExec(syncThrowCtx)).rejects.toBe(syncBoom);
    expect(syncThrowCtx.path).toBe('/api/v1/orders/99');

    const asyncExec = compileStageExecutor(
      [
        handlerStage(async (ctx) => {
          expect(ctx.path).toBe('/orders/99');
          await Promise.resolve();
          ctx.json({ seenPath: ctx.path });
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const asyncCtx = createCtx('GET', '/api/v1/orders/99');
    await asyncExec(asyncCtx);
    expect(asyncCtx.path).toBe('/api/v1/orders/99');
    expect((asyncCtx as { body?: unknown }).body).toEqual({ seenPath: '/orders/99' });

    const asyncBoom = new Error('async mount boom');
    const asyncRejectExec = compileStageExecutor(
      [
        handlerStage(async (ctx) => {
          expect(ctx.path).toBe('/orders/99');
          await Promise.resolve();
          throw asyncBoom;
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api/v1' }
    );
    const asyncRejectCtx = createCtx('GET', '/api/v1/orders/99');
    await expect(asyncRejectExec(asyncRejectCtx)).rejects.toBe(asyncBoom);
    expect(asyncRejectCtx.path).toBe('/api/v1/orders/99');
  });

  it('maps an exact mount path to / and leaves non-matching prefixes untouched', async () => {
    const exactSeen: string[] = [];
    await compileStageExecutor(
      [
        handlerStage((ctx) => {
          exactSeen.push(ctx.path);
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api' }
    )(createCtx('GET', '/api'));
    expect(exactSeen).toEqual(['/']);

    const otherSeen: string[] = [];
    await compileStageExecutor(
      [
        handlerStage((ctx) => {
          otherSeen.push(ctx.path);
        }),
      ],
      { warnDoubleResponse: false, mountPrefix: '/api' }
    )(createCtx('GET', '/apix'));
    expect(otherSeen).toEqual(['/apix']);
  });
});

describe('wrapMountedExecutor', () => {
  it('strips the prefix, restores the path, and leaves non-matching paths alone', async () => {
    const seen: string[] = [];
    const exec = wrapMountedExecutor((ctx) => {
      seen.push(ctx.path);
      return Promise.resolve();
    }, '/api');

    const matching = createCtx('GET', '/api/items');
    await exec(matching);
    expect(seen).toEqual(['/items']);
    expect(matching.path).toBe('/api/items');
    expect((matching as { originalPath?: string }).originalPath).toBe('/api/items');

    seen.length = 0;
    const other = createCtx('GET', '/apix');
    await exec(other);
    expect(seen).toEqual(['/apix']);
    expect(other.path).toBe('/apix');
  });

  it('restores the prefix when the wrapped executor throws synchronously', () => {
    const ctx = createCtx('GET', '/api/items');
    const exec = wrapMountedExecutor(() => {
      throw new Error('inner failed');
    }, '/api');
    expect(() => exec(ctx)).toThrow('inner failed');
    expect(ctx.path).toBe('/api/items');
  });
});

describe('resetRouteMiss404', () => {
  it('clears a router-miss 404 marker only when it owns the status', () => {
    const owned = createCtx();
    owned.status = 404;
    (owned as unknown as { _routeMiss404?: boolean })._routeMiss404 = true;
    resetRouteMiss404(owned);
    expect(owned.status).toBe(200);
    expect((owned as unknown as { _routeMiss404?: boolean })._routeMiss404).toBe(false);

    const foreign = createCtx();
    foreign.status = 404;
    resetRouteMiss404(foreign);
    expect(foreign.status).toBe(404);
  });
});

describe('executor rejection helpers', () => {
  it('normalizes thrown non-Errors and exposes the canonical multiple-next rejection', async () => {
    await expect(rejectSyncError('boom')).rejects.toThrow('boom');
    await expect(rejectMultipleNext()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });
});

describe('onion pipeline execution', () => {
  it('executes one-arg, default-arg, rest-arg, and bound middleware in exact onion order', async () => {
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

    const exec = compileStageExecutor(
      [
        { kind: StageKind.ONION, name: 'oneArg', fn: oneArg },
        { kind: StageKind.ONION, name: 'defaultArg', fn: defaultArg },
        { kind: StageKind.ONION, name: 'restArg', fn: restArg },
        { kind: StageKind.ONION, name: 'bound', fn: bound },
        handlerStage((ctx) => {
          trace.push('handler');
          ctx.send('ok');
        }),
      ],
      { warnDoubleResponse: false }
    );
    const ctx = createCtx();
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
    expect((ctx as { body?: unknown }).body).toBe('ok');
  });
});

describe('direct-stage lane', () => {
  it('runs tagged direct stages in a flat loop and marks settled-synchronously', async () => {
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

    const exec = compileStageExecutor(
      [
        { kind: StageKind.GUARD, name: 'guard', fn: guard },
        { kind: StageKind.VALIDATE, name: 'validate', fn: validate },
        handlerStage((ctx) => {
          trace.push('handler');
          ctx.send('direct-ok');
        }),
        { kind: StageKind.AFTER, name: 'after', fn: after },
      ],
      { warnDoubleResponse: false }
    );
    const ctx = createCtx();
    await exec(ctx);

    expect(trace).toEqual(['guard', 'validate', 'handler', 'after']);
    expect((ctx as { body?: unknown }).body).toBe('direct-ok');
    expect((ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('short-circuits when a guard responds and skips body stages on bodyless requests', async () => {
    const trace: string[] = [];
    const bodyStage = tagStage((_ctx: Context) => {
      trace.push('body');
    }, StageKind.BODY);
    const guard = tagStage((ctx: Context) => {
      trace.push('guard-deny');
      ctx.status = 401;
      ctx.send('unauthorized');
    }, StageKind.GUARD);

    const exec = compileStageExecutor(
      [
        { kind: StageKind.BODY, name: 'body', fn: bodyStage, skipOnBodyless: true },
        { kind: StageKind.GUARD, name: 'guard', fn: guard },
        handlerStage((ctx) => {
          trace.push('handler');
          ctx.send('should-not-run');
        }),
      ],
      { warnDoubleResponse: false, isBodyless: true }
    );
    const ctx = createCtx('GET');
    await exec(ctx);

    expect(trace).toEqual(['guard-deny']);
    expect(ctx.status).toBe(401);
    expect((ctx as { body?: unknown }).body).toBe('unauthorized');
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
          }) as unknown as Middleware,
        },
        handlerStage(() => {
          calls.push('handler');
        }),
      ],
      { warnDoubleResponse: false }
    );
    const downstream: Middleware = async () => {
      calls.push('downstream');
    };
    await composePipeline([slotExec, downstream], false, false)(createCtx());
    expect(calls).toEqual(['guard', 'guard-after', 'handler']);
  });
});

describe('AFTER stages inside an onion pipeline', () => {
  it('executes trailing AFTER stages and suppresses the handler when a guard responds', async () => {
    const events: string[] = [];
    const guardStages: StageIR[] = [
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
          ctx.send('denied');
        }, StageKind.GUARD),
      },
      handlerStage((ctx) => {
        events.push('handler');
        ctx.send('secret');
      }),
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: tagStage(() => {
          events.push('after');
        }, StageKind.AFTER),
      },
    ];

    const ctx = createCtx('GET', '/guarded');
    await compileStageExecutor(guardStages, { warnDoubleResponse: false })(ctx);
    expect(ctx.status).toBe(403);
    expect((ctx as { body?: unknown }).body).toBe('denied');
    expect(events).toEqual(['onion-pre', 'guard-403', 'after', 'onion-post']);

    const allowed: string[] = [];
    const allowExec = compileStageExecutor(
      [
        {
          kind: StageKind.ONION,
          name: 'onion',
          fn: async (_c: Context, next) => {
            allowed.push('onion-pre');
            await next();
            allowed.push('onion-post');
          },
        },
        {
          kind: StageKind.GUARD,
          name: 'allow-guard',
          fn: tagStage(() => {
            allowed.push('allow-guard');
          }, StageKind.GUARD),
        },
        handlerStage((c) => {
          allowed.push('handler');
          c.send('ok');
        }),
        {
          kind: StageKind.AFTER,
          name: 'allow-after',
          fn: tagStage(() => {
            allowed.push('after');
          }, StageKind.AFTER),
        },
      ],
      { warnDoubleResponse: false }
    );
    const allowedCtx = createCtx('GET', '/allowed');
    await allowExec(allowedCtx);
    expect(allowedCtx.status).toBe(200);
    expect(allowed).toEqual(['onion-pre', 'allow-guard', 'handler', 'after', 'onion-post']);
  });
});

describe('middleware guards', () => {
  it('recognizes functions and flattens nested middleware arrays', () => {
    expect(isMiddleware(() => undefined)).toBe(true);
    expect(isMiddleware({})).toBe(false);

    const one = (() => undefined) as unknown as Middleware;
    const two = (() => undefined) as unknown as Middleware;
    expect(flattenMiddleware([one, [two]])).toEqual([one, two]);
    expect(() => flattenMiddleware([one, [1 as never]])).toThrow('Invalid middleware');
  });
});

describe('middleware runner edge paths', () => {
  it('settles synchronously for synchronous middleware at every fastpath length', () => {
    for (const count of [1, 2, 3, 4]) {
      const stack: Middleware[] = Array.from({ length: count }, () => (_ctx) => undefined);
      expect(compose(stack)(createCtx())).toBe(RESOLVED_PROMISE);
    }
  });

  it('invokes two to four terminal stages without a next callback', async () => {
    for (const count of [2, 3, 4]) {
      const calls: number[] = [];
      const stack: Middleware[] = Array.from({ length: count }, (_, index) => (_ctx, next) => {
        calls.push(index);
        return index === count - 1 ? undefined : next();
      });
      await composePipeline(stack, false, true)(createCtx());
      expect(calls).toEqual(Array.from({ length: count }, (_, index) => index));
    }
  });

  it('rejects a synchronous throw from any fastpath position', async () => {
    for (const count of [2, 3, 4]) {
      for (let position = 0; position < count; position++) {
        const stack: Middleware[] = Array.from({ length: count }, (_, index) => (_ctx, next) => {
          if (index === position) throw new Error(`boom-${String(position)}`);
          return next();
        });
        await expect(compose(stack)(createCtx())).rejects.toThrow(`boom-${String(position)}`);
      }
    }
  });

  it('rejects duplicate next() calls for two to four middleware', async () => {
    for (const count of [2, 3, 4]) {
      const stack: Middleware[] = Array.from({ length: count }, (_, index) => async (_ctx, next) => {
        if (index === 0) {
          await next();
          await next();
          return;
        }
        await next();
      });
      await expect(compose(stack)(createCtx())).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
    }
  });

  it('runs middleware when the context has no next slot', async () => {
    const fastCtx = createCtx();
    delete (fastCtx as { setNext?: unknown }).setNext;
    await compose([
      async (_ctx, next) => {
        await next();
      },
    ])(fastCtx);

    const cursorCtx = createCtx();
    delete (cursorCtx as { setNext?: unknown }).setNext;
    const stack: Middleware[] = Array.from({ length: 5 }, () => async (_ctx, next) => {
      await next();
    });
    await compose(stack)(cursorCtx);
  });

  it('continues from the cursor runner into an outer next', async () => {
    const order: string[] = [];
    const stack: Middleware[] = Array.from({ length: 5 }, (_, index) => async (_ctx, next) => {
      order.push(String(index));
      await next();
    });
    await compose(stack)(createCtx(), async () => {
      order.push('outer');
    });
    expect(order).toEqual(['0', '1', '2', '3', '4', 'outer']);
  });
});

describe('handler settlement', () => {
  it('settles a plain object handler return through response adoption', async () => {
    const ctx = createCtx();
    const exec = compileStageExecutor(
      [handlerStage((() => ({ ok: true })) as unknown as Middleware)],
      { warnDoubleResponse: false }
    );
    await exec(ctx);
    expect((ctx as { body?: unknown }).body).toEqual({ ok: true });
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('adopts a web Response and seals next after the body is read', async () => {
    const ctx = createCtx();
    const exec = compileStageExecutor(
      [handlerStage((() => new Response('body')) as unknown as Middleware)],
      { warnDoubleResponse: false }
    );
    await exec(ctx);
    expect((ctx as { body?: unknown }).body).toBeInstanceOf(Uint8Array);
    await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
  });

  it('rejects when a returned Response body read fails', async () => {
    const failing = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('body failed'));
        },
      })
    );
    const exec = compileStageExecutor(
      [handlerStage((() => failing) as unknown as Middleware)],
      { warnDoubleResponse: false }
    );
    await expect(exec(createCtx())).rejects.toThrow('body failed');
  });

  it('rejects a handler whose then accessor throws', async () => {
    const hostile = (() => ({
      get then(): never {
        throw new Error('handler then');
      },
    })) as unknown as Middleware;
    await expect(
      compileStageExecutor([handlerStage(hostile)], { warnDoubleResponse: false })(createCtx())
    ).rejects.toThrow('handler then');
  });
});

describe('direct-stage continuation after asynchronous work', () => {
  it('continues into AFTER stages after an asynchronous handler', async () => {
    const trace: string[] = [];
    const stages: StageIR[] = [
      handlerStage(async (ctx) => {
        await Promise.resolve();
        trace.push('handler');
        ctx.send('ok');
      }),
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: () => {
          trace.push('after');
        },
      },
    ];
    await compileStageExecutor(stages, { warnDoubleResponse: false })(createCtx());
    expect(trace).toEqual(['handler', 'after']);
  });

  it('continues into AFTER stages after an asynchronous handler inside an onion pipeline', async () => {
    const trace: string[] = [];
    const stages: StageIR[] = [
      {
        kind: StageKind.ONION,
        name: 'onion',
        fn: async (_ctx, next) => {
          trace.push('onion>');
          await next();
          trace.push('<onion');
        },
      },
      handlerStage(async (ctx) => {
        await Promise.resolve();
        trace.push('handler');
        ctx.send('ok');
      }),
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: () => {
          trace.push('after');
        },
      },
    ];
    await compileStageExecutor(stages, { warnDoubleResponse: false })(createCtx());
    expect(trace).toEqual(['onion>', 'handler', 'after', '<onion']);
  });

  it('awaits a thenable AFTER stage encountered after an asynchronous handler', async () => {
    const trace: string[] = [];
    const stages: StageIR[] = [
      handlerStage(async (ctx) => {
        await Promise.resolve();
        trace.push('handler');
        ctx.send('ok');
      }),
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: () => {
          trace.push('after');
          return Promise.resolve();
        },
      },
    ];
    await compileStageExecutor(stages, { warnDoubleResponse: false })(createCtx());
    expect(trace).toEqual(['handler', 'after']);
  });

  it('rejects a direct stage throw encountered after an asynchronous handler', async () => {
    const stages: StageIR[] = [
      handlerStage(async (ctx) => {
        await Promise.resolve();
        ctx.send('ok');
      }),
      {
        kind: StageKind.AFTER,
        name: 'after',
        fn: () => {
          throw new Error('after failed');
        },
      },
    ];
    await expect(
      compileStageExecutor(stages, { warnDoubleResponse: false })(createCtx())
    ).rejects.toThrow('after failed');
  });
});

describe('stageToMiddleware thenable handling', () => {
  it('awaits thenable stages and rejects a throwing then accessor', async () => {
    const calls: string[] = [];
    await stageToMiddleware(
      {
        kind: StageKind.BEFORE,
        name: 'thenable',
        fn: () => Promise.resolve(),
      },
      false
    )(createCtx(), async () => {
      calls.push('next');
    });
    expect(calls).toEqual(['next']);

    const hostile = (() => ({
      get then(): never {
        throw new Error('stage then');
      },
    })) as unknown as Middleware;
    await expect(
      stageToMiddleware({ kind: StageKind.BEFORE, name: 'hostile', fn: hostile })(
        createCtx(),
        async () => undefined
      )
    ).rejects.toThrow('stage then');
  });
});

describe('appendStagesWithAfter downstream scanning', () => {
  it('marks downstream AFTER stages for every earlier stage and honors a trailing AFTER', () => {
    const stages: StageIR[] = [
      { kind: StageKind.BEFORE, name: 'before', fn: () => undefined },
      { kind: StageKind.AFTER, name: 'after', fn: () => undefined },
      { kind: StageKind.BEFORE, name: 'late', fn: () => undefined },
    ];
    const target: Middleware[] = [];
    expect(appendStagesWithAfter(target, stages)).toBe(true);
    expect(target).toHaveLength(3);
    expect(appendStagesWithAfter([], stages, true)).toBe(true);
  });
});

describe('compileSlotWithPrefix AFTER handling', () => {
  it('skips the slot when an AFTER pre-stage commits the response', async () => {
    let slotCalls = 0;
    const wrapped = compileSlotWithPrefix(
      [
        {
          kind: StageKind.AFTER,
          name: 'after',
          fn: (ctx) => {
            ctx.send('early');
          },
        },
      ],
      () => {
        slotCalls++;
        return Promise.resolve();
      },
      false
    );
    await wrapped(createCtx());
    expect(slotCalls).toBe(0);
  });
});
