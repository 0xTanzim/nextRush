import { appFetch } from './_shared/test-fetch';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Router, RouterOptions } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';

type CreateRouterFn = (options?: RouterOptions) => Router;

async function loadCreateRouter(): Promise<CreateRouterFn> {
  const routerDist = resolve(import.meta.dirname, '../../../router/dist/index.js');
  const mod = (await import(pathToFileURL(routerDist).href)) as { createRouter: CreateRouterFn };
  return mod.createRouter;
}

describe('app.route() / app.ready() / app.compile() avoid quadratic compileRoutes()', () => {
  it('mounts 50 child routers (10 routes each, including 1 differing strict:false child) with 0 compileRoutes() during route() and ready() and <= 1 during compile()', async () => {
    const createRouter = await loadCreateRouter();
    const rootRouter = createRouter({ caseSensitive: true, strict: true });
    const app = createApp({ router: rootRouter });

    const spies = [vi.spyOn(rootRouter, 'compileRoutes')];
    for (let m = 0; m < 50; m++) {
      const differing = m === 49;
      const child = createRouter(
        differing
          ? { caseSensitive: true, strict: false }
          : { caseSensitive: true, strict: true },
      );
      for (let r = 0; r < 10; r++) {
        const routePath = differing ? `/loose-${r}/` : `/item-${r}`;
        child.get(routePath, (ctx) => ctx.json({ m, r, path: ctx.path, originalPath: ctx.originalPath }));
      }
      spies.push(vi.spyOn(child, 'compileRoutes'));
      app.route(`/m${m}`, child);
    }

    const totalDuringRoute = spies.reduce((acc, s) => acc + s.mock.calls.length, 0);
    expect(totalDuringRoute).toBe(0);

    await app.ready();
    const totalDuringReady = spies.reduce((acc, s) => acc + s.mock.calls.length, 0) - totalDuringRoute;
    expect(totalDuringReady).toBe(0);

    app.compile();
    const rootCompileCalls = spies[0]!.mock.calls.length;
    expect(rootCompileCalls).toBeLessThanOrEqual(1);

    const exactHit = await appFetch(app, new Request('http://localhost/m0/item-0'));
    expect(exactHit.status).toBe(200);
    expect(await exactHit.json()).toEqual({ m: 0, r: 0, path: '/item-0', originalPath: '/m0/item-0' });

    const wrongCase = await appFetch(app, new Request('http://localhost/m0/ITEM-0'));
    expect(wrongCase.status).toBe(404);

    const strictMiss = await appFetch(app, new Request('http://localhost/m0/item-0/'));
    expect(strictMiss.status).toBe(404);

    const looseHitNoSlash = await appFetch(app, new Request('http://localhost/m49/loose-0'));
    expect(looseHitNoSlash.status).toBe(200);

    const looseHitWithSlash = await appFetch(app, new Request('http://localhost/m49/loose-0/'));
    expect(looseHitWithSlash.status).toBe(200);
  });
});
