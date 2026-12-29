import type { Context, HttpMethod } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';

function makeCtx(method: HttpMethod, path: string): Context {
  return {
    method,
    url: path,
    path,
    originalPath: path,
    query: {},
    headers: {},
    params: {},
    status: 200,
    body: undefined,
    responded: false,
    json: (_d: unknown) => {},
    set: () => undefined,
  } as unknown as Context;
}

function createSplitBucketRun() {
  const router = createRouter();
  for (let i = 0; i < 80; i++) {
    router.get(`/api/v1/items${i}/:id`, (ctx) => {
      ctx.body = { i, id: ctx.params.id };
    });
  }
  router.get('/api/v1/:org/settings', (ctx) => {
    ctx.body = { org: ctx.params.org };
  });
  router.get('/api/v1/items0/special', (ctx) => {
    ctx.body = 'special';
  });
  return router.routes();
}

describe('Adversarial Router: high params, DOD fanout, pathological paths & Unicode/emoji', () => {
  it('handles 32, 64, and 100 dynamic parameters cleanly', async () => {
    const router = createRouter();
    for (const n of [32, 64, 100]) {
      const pat = `/hp${n}` + Array.from({ length: n }, (_, i) => `/:p${i}`).join('');
      router.get(pat, (ctx) => {
        ctx.body = ctx.params;
      });
    }
    const run = router.routes();

    for (const n of [32, 64, 100]) {
      const url = `/hp${n}` + Array.from({ length: n }, (_, i) => `/val${i}`).join('');
      const ctx = makeCtx('GET', url);
      await run(ctx, async () => undefined);
      expect(ctx.status).toBe(200);
      expect(Object.keys(ctx.params)).toHaveLength(n);
      expect(ctx.params.p0).toBe('val0');
      expect(ctx.params[`p${n - 1}`]).toBe(`val${n - 1}`);
    }
  });

  it('matches all dynamic routes accurately past DOD_BUCKET_CAP (>32)', async () => {
    const router = createRouter();
    for (let i = 0; i < 45; i++) {
      router.get(`/fan/shared/:a/t${i}/:b`, (ctx) => {
        ctx.body = { i, a: ctx.params.a, b: ctx.params.b };
      });
    }
    const run = router.routes();

    for (const i of [0, 31, 32, 44]) {
      const ctx = makeCtx('GET', `/fan/shared/alpha/t${i}/omega`);
      await run(ctx, async () => undefined);
      expect(ctx.body).toEqual({ i, a: 'alpha', b: 'omega' });
    }
  });

  it('handles 5000 consecutive slashes and 1500 segments without ReDoS or stack overflow', async () => {
    const router = createRouter();
    router.get('/hello', (ctx) => {
      ctx.body = 'ok';
    });
    const run = router.routes();

    const t0 = performance.now();
    const slashCtx = makeCtx('GET', '/'.repeat(5000) + 'hello');
    await run(slashCtx, async () => undefined);
    expect(slashCtx.body).toBe('ok');

    const segCtx = makeCtx('GET', '/a'.repeat(1500));
    await run(segCtx, async () => undefined);
    expect(segCtx.status).toBe(404);
    expect(performance.now() - t0).toBeLessThan(30);
  });

  it('compiles a 6000-segment route without stack overflow', () => {
    const router = createRouter();
    const deep = '/' + Array.from({ length: 6000 }, (_, i) => `s${i}`).join('/');
    router.get(deep, (ctx) => {
      ctx.body = 'deep';
    });
    const compiled = router.compileRoutes();
    const getRoute = compiled.find((r) => r.method === 'GET');
    expect(getRoute).toBeDefined();
    expect(getRoute?.pattern).toBe(deep);
    expect(getRoute?.staticSegments).toHaveLength(6000);
  });

  it('handles emoji, Bengali, and malformed percent escapes safely without throwing', async () => {
    const router = createRouter();
    router.get('/users/🚀/বাংলা/:id', (ctx) => {
      ctx.body = { id: ctx.params.id };
    });
    router.get('/files/*', (ctx) => {
      ctx.body = { wildcard: ctx.params['*'] };
    });
    const run = router.routes();

    const uniCtx = makeCtx(
      'GET',
      '/users/' + encodeURIComponent('🚀') + '/' + encodeURIComponent('বাংলা') + '/' + encodeURIComponent('🔥_99')
    );
    await run(uniCtx, async () => undefined);
    expect(uniCtx.body).toEqual({ id: '🔥_99' });

    const badPctCtx = makeCtx('GET', '/files/%E0%A4%A/bad%ZZ');
    await run(badPctCtx, async () => undefined);
    expect(badPctCtx.body).toEqual({ wildcard: '%E0%A4%A/bad%ZZ' });

    const dotCtx = makeCtx('GET', '/files/%2e%2e/secret');
    await run(dotCtx, async () => undefined);
    expect(dotCtx.status).toBe(400);
  });

  it('prunes 16-branch 12-deep ambiguous param near-misses via depthMask (D-02)', async () => {
    const router = createRouter();
    for (let b = 0; b < 16; b++) {
      const prefix = Array.from({ length: 11 }, (_, i) => (i === 10 ? `:p${b}` : `k${b}_${i}`)).join('/');
      router.get(`/${prefix}/end`, (ctx) => {
        ctx.body = ctx.params[`p${b}`];
      });
    }
    const run = router.routes();
    const missPath = `/${Array.from({ length: 13 }, (_, i) => `k0_${i}`).join('/')}`;
    let bad = 0;
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) {
      const ctx = makeCtx('GET', missPath);
      await run(ctx, async () => undefined);
      if (ctx.status !== 404) bad++;
    }
    const elapsed = performance.now() - t0;
    expect(bad).toBe(0);
    expect(elapsed).toBeLessThan(60);
  });

  it('resolves the param route through the split-bucket tail fallback', async () => {
    const run = createSplitBucketRun();
    const ctx = makeCtx('GET', '/api/v1/acme/settings');
    await run(ctx, async () => undefined);
    expect(ctx.params).toEqual({ org: 'acme' });
    expect(ctx.body).toEqual({ org: 'acme' });
    expect(ctx.status).toBe(200);
  });

  it('resolves a static route inside a split sub-bucket', async () => {
    const run = createSplitBucketRun();
    const specialCtx = makeCtx('GET', '/api/v1/items0/special');
    await run(specialCtx, async () => undefined);
    expect(specialCtx.body).toBe('special');
    expect(specialCtx.status).toBe(200);

    const itemCtx = makeCtx('GET', '/api/v1/items79/abc-79');
    await run(itemCtx, async () => undefined);
    expect(itemCtx.body).toEqual({ i: 79, id: 'abc-79' });
    expect(itemCtx.status).toBe(200);
  });

  it('returns 404 for a path missing every split-bucket route', async () => {
    const run = createSplitBucketRun();
    const missCtx = makeCtx('GET', '/api/v1/unknown/nope');
    await run(missCtx, async () => undefined);
    expect(missCtx.body).toBeUndefined();
    expect(missCtx.status).toBe(404);
  });
});
