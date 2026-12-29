import { appFetch } from './_test-fetch';
import { StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  Controller,
  Get,
  LazyGuardContext,
  SetMetadata,
  UseGuard,
  registerControllers,
  type GuardContext,
} from '../index.js';

describe('multi-guard routes reuse a single LazyGuardContext per request', () => {
  it('passes the exact same LazyGuardContext instance across 3 consecutive sync guards and preserves state/metadata', async () => {
    const seen: GuardContext[] = [];
    const seenPerRequest: GuardContext[][] = [];

    const guard1 = (ctx: GuardContext): boolean => {
      seen.push(ctx);
      ctx.state['order'] = ['g1'];
      return ctx.getMetadata('role') === 'admin';
    };
    const guard2 = (ctx: GuardContext): boolean => {
      seen.push(ctx);
      (ctx.state['order'] as string[]).push('g2');
      return ctx.hasMetadata('role');
    };
    const guard3 = (ctx: GuardContext): boolean => {
      seen.push(ctx);
      (ctx.state['order'] as string[]).push('g3');
      seenPerRequest.push([...seen]);
      seen.length = 0;
      return true;
    };

    tagStageEffects(guard1 as unknown as Middleware, StageEffects.ENFORCES_AUTHN);
    tagStageEffects(guard2 as unknown as Middleware, StageEffects.ENFORCES_AUTHZ);

    @Controller('/multi-guard')
    class MultiGuardController {
      @Get('/sync')
      @SetMetadata('role', 'admin')
      @UseGuard(guard1, guard2, guard3)
      sync() {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [MultiGuardController]);
    await app.ready();

    const compiled = app.compile();
    const route = compiled.ir.routes.find(
      (r) => r.method === 'GET' && r.pattern === '/multi-guard/sync',
    );
    expect(route).toBeDefined();
    const guardStages = route!.stages.filter((s) => s.kind === StageKind.GUARD);
    expect(guardStages).toHaveLength(3);
    expect(guardStages.map((s) => s.name)).toEqual(['guard1', 'guard2', 'guard3']);
    expect(guardStages[0]!.effects ?? 0).toBe(StageEffects.ENFORCES_AUTHN);
    expect(guardStages[1]!.effects ?? 0).toBe(StageEffects.ENFORCES_AUTHZ);
    expect(guardStages[2]!.effects ?? 0).toBe(StageEffects.NONE);

    const res1 = await appFetch(app, new Request('http://localhost/multi-guard/sync'));
    const res2 = await appFetch(app, new Request('http://localhost/multi-guard/sync'));
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    expect(seenPerRequest).toHaveLength(2);
    for (const reqContexts of seenPerRequest) {
      expect(reqContexts).toHaveLength(3);
      expect(reqContexts[0]).toBeInstanceOf(LazyGuardContext);
      expect(reqContexts[0]).toBe(reqContexts[1]);
      expect(reqContexts[1]).toBe(reqContexts[2]);
    }
    expect(seenPerRequest[0]![0]).not.toBe(seenPerRequest[1]![0]);

    await app.close();
  });

  it('reuses the same LazyGuardContext across mixed async and sync guards', async () => {
    const seen: GuardContext[] = [];

    const g1 = async (ctx: GuardContext): Promise<boolean> => {
      await Promise.resolve();
      seen.push(ctx);
      ctx.state['step'] = 1;
      return true;
    };
    const g2 = (ctx: GuardContext): boolean => {
      seen.push(ctx);
      ctx.state['step'] = (ctx.state['step'] as number) + 1;
      return true;
    };
    const g3 = async (ctx: GuardContext): Promise<boolean> => {
      await Promise.resolve();
      seen.push(ctx);
      return ctx.state['step'] === 2;
    };

    @Controller('/multi-guard')
    class AsyncMultiGuardController {
      @Get('/async')
      @UseGuard(g1, g2, g3)
      asyncHandle() {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [AsyncMultiGuardController]);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/multi-guard/async'));
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(3);
    expect(seen[0]).toBe(seen[1]);
    expect(seen[1]).toBe(seen[2]);

    await app.close();
  });

  it('short-circuits on false and non-boolean truthy guard results without invoking later guards or handler', async () => {
    const calls: string[] = [];
    let handlerCalled = false;

    const g1 = (): boolean => {
      calls.push('g1');
      return true;
    };
    const g2 = (): boolean => {
      calls.push('g2');
      return 'yes' as unknown as boolean;
    };
    const g3 = (): boolean => {
      calls.push('g3');
      return true;
    };

    @Controller('/multi-guard')
    class DenyMultiGuardController {
      @Get('/deny')
      @UseGuard(g1, g2, g3)
      deny() {
        handlerCalled = true;
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [DenyMultiGuardController]);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/multi-guard/deny'));
    expect(res.status).toBe(403);
    expect(calls).toEqual(['g1', 'g2']);
    expect(handlerCalled).toBe(false);

    await app.close();
  });

  it('short-circuits on async guard returning false without invoking later guards or handler', async () => {
    const calls: string[] = [];
    let handlerCalled = false;

    const g1 = async (): Promise<boolean> => {
      calls.push('g1');
      await Promise.resolve();
      return true;
    };
    const g2 = async (): Promise<boolean> => {
      calls.push('g2');
      await Promise.resolve();
      return false;
    };
    const g3 = (): boolean => {
      calls.push('g3');
      return true;
    };

    @Controller('/multi-guard')
    class AsyncDenyController {
      @Get('/async-deny')
      @UseGuard(g1, g2, g3)
      deny() {
        handlerCalled = true;
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [AsyncDenyController]);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/multi-guard/async-deny'));
    expect(res.status).toBe(403);
    expect(calls).toEqual(['g1', 'g2']);
    expect(handlerCalled).toBe(false);

    await app.close();
  });

  it('propagates sync throws and async rejections without invoking later guards or handler', async () => {
    const syncCalls: string[] = [];
    const asyncCalls: string[] = [];
    let handlerCalled = false;

    @Controller('/multi-guard')
    class ThrowMultiGuardController {
      @Get('/throw-sync')
      @UseGuard(
        () => {
          syncCalls.push('g1');
          return true;
        },
        () => {
          syncCalls.push('g2');
          throw new Error('sync guard boom');
        },
        () => {
          syncCalls.push('g3');
          return true;
        },
      )
      throwSync() {
        handlerCalled = true;
        return { ok: true };
      }

      @Get('/throw-async')
      @UseGuard(
        async () => {
          asyncCalls.push('g1');
          return true;
        },
        async () => {
          asyncCalls.push('g2');
          throw new Error('async guard boom');
        },
        () => {
          asyncCalls.push('g3');
          return true;
        },
      )
      throwAsync() {
        handlerCalled = true;
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [ThrowMultiGuardController]);
    await app.ready();

    const syncRes = await appFetch(app, new Request('http://localhost/multi-guard/throw-sync'));
    expect(syncRes.status).toBe(500);
    expect(syncCalls).toEqual(['g1', 'g2']);

    const asyncRes = await appFetch(app, new Request('http://localhost/multi-guard/throw-async'));
    expect(asyncRes.status).toBe(500);
    expect(asyncCalls).toEqual(['g1', 'g2']);
    expect(handlerCalled).toBe(false);

    await app.close();
  });
});
