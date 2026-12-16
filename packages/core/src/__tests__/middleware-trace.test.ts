import { describe, expect, it, vi } from 'vitest';
import { MIDDLEWARE_META, type Context, type Middleware, type TraceHop } from '@nextrush/types';
import { composePipeline } from '@nextrush/types/executor';
import { composeTracedPipeline, type PipelineTraceObserver } from '../middleware-trace';

function createMockContext(path = '/'): Context & {
  _responseHeaders: Headers;
  body: unknown;
} {
  const _responseHeaders = new Headers();
  const ctx = {
    path,
    method: 'GET',
    status: 200,
    responded: false,
    body: undefined as unknown,
    state: {} as Record<string | symbol, unknown>,
    _responseHeaders,
    setHeader(name: string, value: string) {
      _responseHeaders.set(name, value);
    },
    json(data: unknown, status?: number) {
      if (status !== undefined) ctx.status = status;
      _responseHeaders.set('content-type', 'application/json');
      ctx.body = data;
      ctx.responded = true;
    },
  };
  return ctx as unknown as Context & { _responseHeaders: Headers; body: unknown };
}

function markResponded(ctx: Context): void {
  (ctx as unknown as { responded: boolean }).responded = true;
}

function tagMiddleware(fn: Middleware, name: string, category = 'middleware'): Middleware {
  (fn as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = { name, category };
  return fn;
}

describe('composePipeline traceObserver', () => {
  describe('behavioural equivalence with untraced execution', () => {
    it('matches sync, async, short-circuit, error, and multiple-next semantics across 0/1/2/3/4+ stacks', async () => {
      const scenarios: {
        name: string;
        stack: Middleware[];
        expectError?: RegExp;
      }[] = [
        {
          name: 'empty stack',
          stack: [],
        },
        {
          name: 'single sync handler',
          stack: [
            (ctx) => {
              ctx.status = 201;
              markResponded(ctx);
            },
          ],
        },
        {
          name: 'two-stage async onion',
          stack: [
            async (ctx, next) => {
              (ctx.state as Record<string, string[]>).order = ['m1:before'];
              await next();
              (ctx.state as Record<string, string[]>).order!.push('m1:after');
            },
            async (ctx) => {
              await Promise.resolve();
              (ctx.state as Record<string, string[]>).order!.push('m2:handle');
              ctx.status = 200;
              markResponded(ctx);
            },
          ],
        },
        {
          name: 'three-stage short-circuit',
          stack: [
            async (ctx, next) => {
              (ctx.state as Record<string, string[]>).order = ['m1'];
              await next();
            },
            (ctx) => {
              (ctx.state as Record<string, string[]>).order!.push('m2:short-circuit');
              ctx.status = 403;
              markResponded(ctx);
            },
            (ctx) => {
              (ctx.state as Record<string, string[]>).order!.push('m3:unreachable');
            },
          ],
        },
        {
          name: 'four-stage tail-call + async + header mutation',
          stack: [
            (ctx, next) => {
              (ctx as unknown as { setHeader(k: string, v: string): void }).setHeader('x-a', '1');
              return next();
            },
            async (ctx, next) => {
              await next();
              (ctx as unknown as { setHeader(k: string, v: string): void }).setHeader('x-b', '2');
            },
            async (_ctx, next) => {
              await Promise.resolve();
              await next();
            },
            (ctx) => {
              ctx.status = 204;
              markResponded(ctx);
            },
          ],
        },
        {
          name: 'sync throw propagates identically',
          stack: [
            async (_ctx, next) => {
              await next();
            },
            () => {
              throw new Error('boom-sync');
            },
          ],
          expectError: /boom-sync/,
        },
        {
          name: 'multiple next() rejects identically',
          stack: [
            async (_ctx, next) => {
              await next();
              await next();
            },
            () => {
              return;
            },
          ],
          expectError: /next\(\) called multiple times/,
        },
      ];

      for (const scenario of scenarios) {
        const plainRunner = composePipeline(scenario.stack, false, false);
        const hops: TraceHop[] = [];
        const tracedRunner = composeTracedPipeline(scenario.stack, false, false, {
          onStageEnd: (hop) => hops.push(hop),
        });

        const plainCtx = createMockContext('/test');
        const tracedCtx = createMockContext('/test');

        if (scenario.expectError !== undefined) {
          await expect(plainRunner(plainCtx)).rejects.toThrow(scenario.expectError);
          await expect(tracedRunner(tracedCtx)).rejects.toThrow(scenario.expectError);
        } else {
          await plainRunner(plainCtx);
          await tracedRunner(tracedCtx);
          expect(tracedCtx.status).toBe(plainCtx.status);
          expect(tracedCtx.responded).toBe(plainCtx.responded);
          expect(tracedCtx.state).toEqual(plainCtx.state);
          expect([...tracedCtx._responseHeaders.entries()]).toEqual([
            ...plainCtx._responseHeaders.entries(),
          ]);
        }
      }
    });
  });

  describe('microtask-safe unawaited next() detection (all 4 shapes)', () => {
    it('does NOT false-positive on tail-call (ctx, next) => next()', async () => {
      const hops: TraceHop[] = [];
      const unawaited: TraceHop[] = [];
      const observer: PipelineTraceObserver = {
        onStageEnd: (hop) => hops.push(hop),
        onUnawaitedNext: (hop) => unawaited.push(hop),
      };

      const runner = composeTracedPipeline(
        [
          tagMiddleware((_ctx, next) => next(), 'tail-call'),
          tagMiddleware(async (ctx) => {
            await new Promise((r) => setTimeout(r, 10));
            ctx.status = 200;
            markResponded(ctx);
          }, 'slow-handler'),
        ],
        false,
        false,
        observer
      );

      await runner(createMockContext('/tail'));
      expect(unawaited).toHaveLength(0);
      expect(hops.find((h) => h.name === 'tail-call')?.unawaitedNext).toBeUndefined();
    });

    it('does NOT false-positive on async (ctx, next) => { await next(); }', async () => {
      const unawaited: TraceHop[] = [];
      const runner = composeTracedPipeline(
        [
          tagMiddleware(async (_ctx, next) => {
            await next();
          }, 'awaited-async'),
          tagMiddleware(async (ctx) => {
            await new Promise((r) => setTimeout(r, 10));
            markResponded(ctx);
          }, 'slow-handler'),
        ],
        false,
        false,
        { onUnawaitedNext: (hop) => unawaited.push(hop) }
      );

      await runner(createMockContext('/awaited'));
      expect(unawaited).toHaveLength(0);
    });

    it('detects unawaited async (ctx, next) => { next(); }', async () => {
      const hops: TraceHop[] = [];
      const unawaited: TraceHop[] = [];
      let releaseDownstream!: () => void;
      const downstreamGate = new Promise<void>((r) => {
        releaseDownstream = r;
      });

      const runner = composeTracedPipeline(
        [
          tagMiddleware(async (_ctx, next) => {
            void next();
          }, 'buggy-unawaited'),
          tagMiddleware(async (ctx) => {
            await downstreamGate;
            markResponded(ctx);
          }, 'slow-downstream'),
        ],
        false,
        false,
        {
          onStageEnd: (hop) => hops.push(hop),
          onUnawaitedNext: (hop) => unawaited.push(hop),
        }
      );

      await runner(createMockContext('/unawaited'));
      expect(unawaited).toHaveLength(1);
      expect(unawaited[0]!.name).toBe('buggy-unawaited');
      expect(unawaited[0]!.unawaitedNext).toBe(true);

      releaseDownstream();
      await new Promise((r) => setTimeout(r, 5));
    });

    it('records threw: true and unawaitedNext: undefined on sync throw', async () => {
      const hops: TraceHop[] = [];
      const unawaited: TraceHop[] = [];
      const runner = composeTracedPipeline(
        [
          tagMiddleware(() => {
            throw new Error('sync-boom');
          }, 'throwing-mw'),
        ],
        false,
        false,
        {
          onStageEnd: (hop) => hops.push(hop),
          onUnawaitedNext: (hop) => unawaited.push(hop),
        }
      );

      await expect(runner(createMockContext('/throw'))).rejects.toThrow('sync-boom');
      expect(unawaited).toHaveLength(0);
      expect(hops).toHaveLength(1);
      expect(hops[0]!.threw).toBe(true);
      expect(hops[0]!.unawaitedNext).toBeUndefined();
    });
  });

  describe('double-response, hanging middleware, and metadata reporting', () => {
    it('detects double response when middleware responds before calling next()', async () => {
      const doubleResponses: number[] = [];
      const hops: TraceHop[] = [];
      const runner = composeTracedPipeline(
        [
          tagMiddleware(async (ctx, next) => {
            markResponded(ctx);
            await next();
          }, 'early-responder'),
          tagMiddleware((ctx) => {
            ctx.status = 201;
          }, 'downstream'),
        ],
        false,
        false,
        {
          onStageEnd: (hop) => hops.push(hop),
          onDoubleResponse: (idx) => doubleResponses.push(idx),
        }
      );

      await runner(createMockContext('/double'));
      expect(doubleResponses).toContain(0);
      expect(hops.find((h) => h.name === 'early-responder')?.doubleResponse).toBe(true);
    });

    it('emits hang warning when stage exceeds hangTimeoutMs and reports custom/unknown for untagged middleware', async () => {
      const hangs: number[] = [];
      const hops: TraceHop[] = [];
      const runner = composeTracedPipeline(
        [
          async (ctx) => {
            await new Promise((r) => setTimeout(r, 35));
            markResponded(ctx);
          },
        ],
        false,
        false,
        {
          hangTimeoutMs: 10,
          onStageEnd: (hop) => hops.push(hop),
          onHangWarning: (idx) => hangs.push(idx),
        }
      );

      await runner(createMockContext('/hang'));
      expect(hangs).toEqual([0]);
      expect(hops[0]!.hung).toBe(true);
      expect(hops[0]!.name).toBe('custom/unknown');
      expect(hops[0]!.state).toBe('unknown');
    });
  });

  describe('metadata stage fallbacks and raw header snapshots', () => {
    it('derives hop stage from scope when category is absent and defaults when both are absent', async () => {
      const hops: TraceHop[] = [];
      const scoped: Middleware = (_ctx, next) => next();
      (scoped as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
        name: 'scoped',
        scope: 'route',
      };
      const bare: Middleware = (_ctx, next) => next();
      (bare as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = { name: 'bare' };

      const runner = composeTracedPipeline([scoped, bare], false, false, {
        onStageEnd: (hop) => hops.push(hop),
      });
      await runner(createMockContext('/meta-arms'));
      expect(hops.find((h) => h.name === 'scoped')?.stage).toBe('route');
      expect(hops.find((h) => h.name === 'bare')?.stage).toBe('middleware');
    });

    it('snapshots raw node-style headers including array, numeric, and opaque values', async () => {
      const hops: TraceHop[] = [];
      const ctx = createMockContext('/raw-headers') as Context & {
        res?: { getHeaders: () => Record<string, unknown> };
        _responseHeaders: Headers;
      };
      let snapshotCount = 0;
      ctx.res = {
        getHeaders: () => {
          snapshotCount++;
          if (snapshotCount === 1) return {};
          return {
            'x-list': ['1', '2'],
            'x-num': 42,
            'x-bool': true,
            'x-mixed': [true, 'tail'],
            'x-skip': undefined,
          };
        },
      };

      const runner = composeTracedPipeline(
        [
          (_ctx, next) => next(),
        ],
        false,
        false,
        { onStageEnd: (hop) => hops.push(hop) },
      );
      await runner(ctx);
      expect(hops).toHaveLength(1);
      expect(hops[0]!.headersAdded).toEqual({
        'x-list': '1, 2',
        'x-num': '42',
        'x-bool': '',
        'x-mixed': ', tail',
      });
    });

    it('falls back to the wall clock when performance.now is unavailable', async () => {
      const hops: TraceHop[] = [];
      const runner = composeTracedPipeline([(_ctx, next) => next()], false, false, {
        onStageEnd: (hop) => hops.push(hop),
      });

      const original = globalThis.performance;
      try {
        vi.stubGlobal('performance', undefined);
        await runner(createMockContext('/no-perf'));
        vi.stubGlobal('performance', {});
        await runner(createMockContext('/no-now'));
      } finally {
        vi.stubGlobal('performance', original);
        vi.unstubAllGlobals();
      }
      expect(hops).toHaveLength(2);
      expect(hops.every((h) => Number.isFinite(h.durationMs) && h.durationMs >= 0)).toBe(true);
    });
  });
});
