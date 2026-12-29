import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@nextrush/types';
import { INSPECT_PROVIDER, MIDDLEWARE_META } from '@nextrush/stage-meta';
import esbuild from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import { acceptQuery, createRouter, endpoint } from '../index';
import { doctorRouter, explainRoute, inspectRouter } from '../ax';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

describe('@nextrush/router tree-shaking and AX split', () => {
  it('excludes accept-query, captureSourceOrigin, and INSPECT_PROVIDER from a plain GET / router bundle', async () => {
    const result = await esbuild.build({
      stdin: {
        contents: `
          import { createRouter } from './packages/router/src/index.ts';
          const router = createRouter();
          router.get('/', (ctx) => ctx.send('ok'));
          export { router };
        `,
        resolveDir: REPO_ROOT,
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      format: 'esm',
      platform: 'neutral',
      conditions: ['nextrush-source', 'import', 'default'],
      metafile: true,
      write: false,
    });

    const text = result.outputFiles[0]!.text;
    const outMeta = Object.values(result.metafile.outputs)[0]!;
    const includedFiles = Object.entries(outMeta.inputs)
      .filter(([, info]) => info.bytesInOutput > 0)
      .map(([file]) => file);

    expect(includedFiles.some((f) => f.includes('accept-query.ts'))).toBe(false);
    expect(text).not.toContain('UnsupportedQueryMediaTypeError');
    expect(text).not.toContain('packages/router/src/');
    expect(text).not.toContain('nextrush.inspect.provider');
  });

  it('omits INSPECT_PROVIDER from default Router while @nextrush/router/ax preserves full inspection', () => {
    const child = createRouter({ captureOrigins: true });
    const authMw = Object.assign(async (_ctx: Context, next: () => Promise<void>) => next(), {
      [MIDDLEWARE_META]: { name: 'jwtAuth', category: 'auth' },
    });
    child.use(authMw);
    child.get('/users', endpoint({ summary: 'List users' }), (ctx) => ctx.json([]));

    const root = createRouter({ captureOrigins: true });
    root.group('/admin', [authMw], (g) => {
      g.get('/health', (ctx) => ctx.send('ok'));
    });
    root.mount('/api', child);

    expect((root as unknown as Record<symbol, unknown>)[INSPECT_PROVIDER]).toBeUndefined();

    const inspection = inspectRouter(root);
    expect(inspection.schema).toBe('nextrush.router.ax.v1');
    expect(inspection.options).toEqual({ prefix: '', caseSensitive: false, strict: false });
    expect(inspection.mounts).toHaveLength(1);
    expect(inspection.mounts[0]).toMatchObject({
      prefix: '/api',
      middlewareCount: 1,
      childrenCount: 1,
      state: 'declared',
    });
    expect(inspection.mounts[0]?.origin).toBeDefined();
    expect(inspection.groups).toHaveLength(1);
    expect(inspection.groups[0]).toMatchObject({
      prefix: '/admin',
      middlewareCount: 1,
      state: 'declared',
    });
    expect(inspection.groups[0]?.origin).toBeDefined();
    const userRoute = inspection.routes.find((r) => r.path === '/api/users');
    expect(userRoute).toBeDefined();
    expect(userRoute?.mountPrefix).toBe('/api');
    expect(userRoute?.metadata).toMatchObject({ summary: 'List users' });
    expect(userRoute?.origin).toBeDefined();
    expect(userRoute?.middleware.some((m) => m.name === 'jwtAuth')).toBe(true);

    expect(explainRoute(root, 'GET', '/api/users').matched).toBe(true);
    expect(doctorRouter(root).status).toBe('healthy');
  });

  it('preserves acceptQuery coalescing and 415 enforcement when opted in', async () => {
    const router = createRouter();
    const handler = vi.fn((ctx: Context) => ctx.json({ ok: true }));
    router.query(
      '/search',
      acceptQuery(['application/json']),
      acceptQuery(['application/sql'], { allowEmptyBody: true }),
      handler
    );

    const compiled = router.compileRoutes().find((r) => r.method === 'QUERY' && r.pattern === '/search');
    expect(compiled?.metadata?.acceptQuery).toEqual(['application/json', 'application/sql']);

    const headers: Record<string, string> = {};
    const set = vi.fn((k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    });
    const okCtx = {
      method: 'QUERY',
      path: '/search',
      params: {},
      headers: { 'content-type': 'application/sql' },
      status: 200,
      responded: false,
      state: {},
      get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/sql' : undefined),
      set,
      json: vi.fn(),
      send: vi.fn(),
    } as unknown as Context;

    await router.routes()(okCtx, async () => undefined);
    expect(handler).toHaveBeenCalledOnce();
    expect(headers['accept-query']).toBe('application/json, application/sql');

    const badCtx = {
      ...okCtx,
      headers: { 'content-type': 'text/plain' },
      get: (k: string) => (k.toLowerCase() === 'content-type' ? 'text/plain' : undefined),
    } as unknown as Context;

    await expect(router.routes()(badCtx, async () => undefined)).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
    });
  });
});
