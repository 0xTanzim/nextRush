import { describe, expect, it } from 'vitest';
import { StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, CompiledSlot, Context, HttpMethod, Next } from '@nextrush/types';
import type { MountSegmentPlan } from '../compiler/dispatch-plan';
import { compileMountSeq } from '../compiler/mount-seq-dispatch';

function makeContext(method: HttpMethod, path: string): Context {
  const ctx = {
    method,
    path,
    originalPath: path,
    url: path,
    status: 200,
    responded: false,
    headers: Object.create(null),
    params: Object.create(null),
    query: Object.create(null),
    state: Object.create(null),
    body: undefined as unknown,
    json(data: unknown, status?: number) {
      if (typeof status === 'number') ctx.status = status;
      ctx.body = data;
      ctx.responded = true;
    },
    set() {},
  };
  return ctx as unknown as Context;
}

function makeRoute(id: number, pattern: string, mountPrefix: string): CompiledRouteIR {
  return {
    id,
    method: 'GET',
    pattern,
    mountPrefix,
    handler: async () => {},
    middlewares: [],
    stages: [],
  } as unknown as CompiledRouteIR;
}

describe('compileMountSeq cross-app guard cache isolation', () => {
  it('never reuses outer app guard cache inside a delegated inner app or bypasses outer auth', async () => {
    const trace: string[] = [];

    const innerSlotA: CompiledSlot = {
      route: makeRoute(2, '/inner-a/x', '/inner-a'),
      exec: async (ctx: Context) => {
        trace.push('innerA:/x');
        ctx.json({ from: 'innerA' });
      },
    } as CompiledSlot;
    const innerSlotB: CompiledSlot = {
      route: makeRoute(3, '/inner-b/y', '/inner-b'),
      exec: async (ctx: Context) => {
        trace.push('innerB:/y');
        ctx.json({ from: 'innerB' });
      },
    } as CompiledSlot;

    const innerGuards: MountSegmentPlan[] = [
      {
        preStages: [
          {
            kind: StageKind.ONION,
            fn: async (_ctx: Context, next: Next) => {
              trace.push('inner:mw0');
              await next();
            },
          },
        ],
      } as unknown as MountSegmentPlan,
      {
        preStages: [
          {
            kind: StageKind.ONION,
            fn: async (_ctx: Context, next: Next) => {
              trace.push('inner:mw1');
              await next();
            },
          },
        ],
      } as unknown as MountSegmentPlan,
    ];

    const innerDispatch = compileMountSeq(
      innerGuards,
      [],
      new Map<string | number, number>([
        [innerSlotA.route.id, 0],
        [innerSlotB.route.id, 1],
      ]),
      false,
      (ctx) =>
        ctx.path === '/inner-a/x' ? innerSlotA : ctx.path === '/inner-b/y' ? innerSlotB : undefined,
      async (ctx, slot) => slot.exec(ctx),
      async (ctx) => {
        ctx.json({ error: 'not found' }, 404);
      }
    );

    const outerSlotA: CompiledSlot = {
      route: makeRoute(2, '/a/public', '/a'),
      exec: async (ctx: Context) => {
        trace.push('outerA:/public');
        ctx.json({ from: 'outerA' });
      },
    } as CompiledSlot;
    const outerSlotB: CompiledSlot = {
      route: makeRoute(3, '/b/secret', '/b'),
      exec: async (ctx: Context) => {
        trace.push('outerB:/secret');
        ctx.json({ from: 'outerB-SECRET' });
      },
    } as CompiledSlot;

    const outerGuards: MountSegmentPlan[] = [
      {
        preStages: [
          {
            kind: StageKind.ONION,
            fn: async (_ctx: Context, next: Next) => {
              trace.push('outer:mw0');
              await next();
            },
          },
        ],
      } as unknown as MountSegmentPlan,
      {
        preStages: [
          {
            kind: StageKind.ONION,
            fn: async (ctx: Context, next: Next) => {
              trace.push('outer:mw1-before-inner');
              await innerDispatch(ctx);
              trace.push(`outer:mw1-after-inner(responded=${ctx.responded},status=${ctx.status})`);
              if (!ctx.responded) {
                ctx.json({ error: 'forbidden' }, 403);
                return;
              }
              await next();
            },
          },
        ],
      } as unknown as MountSegmentPlan,
    ];

    const outerDispatch = compileMountSeq(
      outerGuards,
      [],
      new Map<string | number, number>([
        [outerSlotA.route.id, 0],
        [outerSlotB.route.id, 1],
      ]),
      false,
      (ctx) =>
        ctx.path === '/a/public' ? outerSlotA : ctx.path === '/b/secret' ? outerSlotB : undefined,
      async (ctx, slot) => slot.exec(ctx),
      async (ctx) => {
        ctx.json({ error: 'not found' }, 404);
      }
    );

    const ctx = makeContext('GET', '/b/secret');
    await outerDispatch(ctx);

    expect(trace).not.toContain('outerB:/secret');
    expect(ctx.status).toBe(404);
  });

  it('releases _guardCache after a matched guard-1 cache hit so pool recycling works', async () => {
    const slotA: CompiledSlot = {
      route: makeRoute(2, '/a/public', '/a'),
      exec: async (ctx: Context) => ctx.json({ from: 'A' }),
    } as CompiledSlot;
    const slotB: CompiledSlot = {
      route: makeRoute(3, '/b/hit', '/b'),
      exec: async (ctx: Context) => ctx.json({ from: 'B' }),
    } as CompiledSlot;

    const guards: MountSegmentPlan[] = [
      {
        preStages: [{ kind: StageKind.ONION, fn: async (_c: Context, next: Next) => next() }],
      } as unknown as MountSegmentPlan,
      {
        preStages: [{ kind: StageKind.ONION, fn: async (_c: Context, next: Next) => next() }],
      } as unknown as MountSegmentPlan,
    ];

    const dispatch = compileMountSeq(
      guards,
      [],
      new Map<string | number, number>([
        [slotA.route.id, 0],
        [slotB.route.id, 1],
      ]),
      false,
      (ctx) => (ctx.path === '/a/public' ? slotA : ctx.path === '/b/hit' ? slotB : undefined),
      async (ctx, slot) => slot.exec(ctx),
      async (ctx) => ctx.json({ error: 'not found' }, 404)
    );

    const ctx = makeContext('GET', '/b/hit');
    await dispatch(ctx);

    expect(ctx.status).toBe(200);
    expect((ctx as unknown as { _guardCache?: unknown })._guardCache).toBeUndefined();
  });
});
