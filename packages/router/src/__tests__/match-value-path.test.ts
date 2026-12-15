import type { Context, RouteHandler } from '@nextrush/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalizePath } from '../canonicalize';
import { createRouter, type Router } from '../router';

const noop: RouteHandler = async () => {};

function createCtx(path: string, method = 'GET'): Context {
  return { method, path, params: {}, set: () => undefined } as unknown as Context;
}

async function dispatch(router: Router, path: string, method = 'GET'): Promise<Context> {
  const ctx = createCtx(path, method);
  await router.routes()(ctx, async () => {});
  return ctx;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Dispatch: bound values keep the casing the request wrote', () => {
  it('a mixed-case static segment still matches, and the parameter keeps its case', async () => {
    const router = createRouter();
    router.get('/users/:id', noop);

    const ctx = await dispatch(router, '/Users/ABC123');

    expect(ctx.params.id).toBe('ABC123');
    expect(ctx.path).toBe('/users/abc123');
  });

  it('a wildcard keeps its case and its inner slashes', async () => {
    const router = createRouter();
    router.get('/files/*', noop);

    const ctx = await dispatch(router, '/files/Foo/Bar.TXT');

    expect(ctx.params['*']).toBe('Foo/Bar.TXT');
  });

  it('a parameter and a trailing wildcard both keep their case', async () => {
    const router = createRouter();
    router.get('/g/:x/*', noop);

    const ctx = await dispatch(router, '/g/ABC/Def/GHI');

    expect(ctx.params.x).toBe('ABC');
    expect(ctx.params['*']).toBe('Def/GHI');
  });

  it('doubled and trailing slashes collapse without touching the value casing', async () => {
    const router = createRouter();
    router.get('/users/:id', noop);

    const ctx = await dispatch(router, '//Users//ABC123//');

    expect(ctx.params.id).toBe('ABC123');
  });

  it('a percent-encoded uppercase parameter decodes with its case intact', async () => {
    const router = createRouter();
    router.get('/users/:id', noop);

    const ctx = await dispatch(router, '/users/ABC%2Fdef');

    expect(ctx.params.id).toBe('ABC/def');
  });

  it('a fold that changes a character length does not shift later values', async () => {
    const router = createRouter();
    router.get('/users/:first/:second', noop);

    const ctx = await dispatch(router, '/Users/\u0130/XYZ');

    expect(ctx.params.first).toBe('\u0130');
    expect(ctx.params.second).toBe('XYZ');
  });

  it('the OPTIONS/405 path walk is unaffected — it binds no values', async () => {
    const router = createRouter();
    router.get('/users/:id', noop);

    const ctx = await dispatch(router, '/Users/ABC123', 'POST');

    expect(ctx.status).toBe(404);
    expect(Object.keys(ctx.params)).toEqual([]);
  });
});

describe('Router.match: the public two-argument entry point is unchanged', () => {
  it('still normalizes its own raw input', () => {
    const router = createRouter();
    router.get('/users/:id', noop);

    expect(router.match('GET', '/Users/AbC')?.params.id).toBe('AbC');
  });

  it('preserves case and structure when matching folds', () => {
    const result = canonicalizePath('//Users/ABC123//', false, false);

    expect(result.path).toBe('/users/abc123');
    expect(result.valuePath).toBe('/Users/ABC123');
    expect(result.valuePath.split('/').length).toBe(result.path.split('/').length);
  });

  it('preserves original case across a fold that changes a character length', () => {
    const result = canonicalizePath('/Users/\u0130/XYZ', false, false);

    expect(result.valuePath).toBe('/Users/\u0130/XYZ');
    expect(result.valuePath.split('/').length).toBe(result.path.split('/').length);
  });

});
