import { appFetch } from './_shared/test-fetch';
import { INSPECT_PROVIDER, StageKind } from '@nextrush/stage-meta';
import type { CompiledMatcher, CompiledRouteIR, Middleware, Router } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { hasUnsafeDotSeg, matchingOptionsOf } from '../compiler/router-options';
import { createMockContext } from './_shared/create-mock-context';

function createTraversalTestRouter(): Router {
  const secretHandler: Middleware = (ctx) => {
    ctx.json({ secret: true });
  };
  const filesHandler: Middleware = (ctx) => {
    ctx.json({ filePath: ctx.path });
  };
  const routes: CompiledRouteIR[] = [
    {
      id: 2,
      method: 'GET',
      pattern: '/admin/secret',
      handler: secretHandler,
      autoHead: false,
      staticSegments: ['admin', 'secret'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'secretHandler',
          fn: secretHandler,
        },
      ],
    },
    {
      id: 3,
      method: 'GET',
      pattern: '/files/*',
      handler: filesHandler,
      autoHead: false,
      staticSegments: ['files'],
      params: [],
      isWildcard: true,
      allowHeader: 'GET',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'filesHandler',
          fn: filesHandler,
        },
      ],
    },
  ];

  const noopMw: Middleware = async (_ctx, next) => next();
  return {
    get: () => {
      throw new Error('not needed');
    },
    post: () => {
      throw new Error('not needed');
    },
    put: () => {
      throw new Error('not needed');
    },
    delete: () => {
      throw new Error('not needed');
    },
    patch: () => {
      throw new Error('not needed');
    },
    query: () => {
      throw new Error('not needed');
    },
    head: () => {
      throw new Error('not needed');
    },
    options: () => {
      throw new Error('not needed');
    },
    all: () => {
      throw new Error('not needed');
    },
    route: () => {
      throw new Error('not needed');
    },
    use: () => {
      throw new Error('not needed');
    },
    redirect: () => {
      throw new Error('not needed');
    },
    routes: () => noopMw,
    match: () => null,
    compileRoutes: () => routes,
    compileMatcher: (compiled = routes): CompiledMatcher => ({
      match(method, path) {
        if (method !== 'GET') return null;
        if (path === '/admin/secret') {
          return { route: compiled[0]!, params: Object.create(null) as Record<string, string> };
        }
        if (path.startsWith('/files/')) {
          return { route: compiled[1]!, params: { '*': path.slice('/files/'.length) } };
        }
        return null;
      },
      findAllowed() {
        return { allowHeader: 'GET', allowed: ['GET'] };
      },
    }),
  } as unknown as Router;
}

describe('router-options extraction and dot-segment traversal defenses', () => {
  it('flags raw, percent-encoded, backslash, null-byte, and overlong dot-segment inputs', () => {
    const hostile = [
      '/files/../admin/secret',
      '/files/./admin/secret',
      '/files/%2e%2e/admin/secret',
      '/files/%2E%2E/admin/secret',
      '/files/.%2e/admin/secret',
      '/files/%2e./admin/secret',
      '/%2e/admin/secret',
      '/files/%00/secret',
      '/files/\\admin',
      '/files/%5cadmin',
      '/files/%c0/secret',
      '/files/%c1/secret',
      '/files/..',
      '/.',
    ];

    for (const candidate of hostile) {
      expect(hasUnsafeDotSeg(candidate), candidate).toBe(true);
    }
  });

  it('allows benign double-dot substrings, encoded slashes (%2F), and malformed unrelated escapes without false positives', () => {
    const benign = [
      '/files/v1..2/report.pdf',
      '/files/a..b/item',
      '/files/report%2F2026.pdf',
      '/files/release-v2.0.0/notes',
      '/files/%zz/literal',
    ];

    for (const candidate of benign) {
      expect(hasUnsafeDotSeg(candidate), candidate).toBe(false);
    }
  });

  it('extracts router matching options via INSPECT_PROVIDER safely for valid and invalid targets', () => {
    expect(matchingOptionsOf(null)).toBeUndefined();
    expect(matchingOptionsOf(undefined)).toBeUndefined();
    expect(matchingOptionsOf('router')).toBeUndefined();
    expect(matchingOptionsOf({})).toBeUndefined();
    expect(matchingOptionsOf({ [INSPECT_PROVIDER]: 'not-a-fn' })).toBeUndefined();

    const withOpts = {
      [INSPECT_PROVIDER]: () => ({
        data: { prefix: '/api', caseSensitive: true, strict: true, decode: false },
      }),
    };
    expect(matchingOptionsOf(withOpts)).toEqual({
      prefix: '/api',
      caseSensitive: true,
      strict: true,
      decode: false,
    });
  });

  it('rejects dot-segment traversals with 400 before handlers while allowing benign v1..2 and %2F paths', async () => {
    const app = createApp({ router: createTraversalTestRouter() });
    await app.ready();
    const handle = app.callback();

    for (const rawPath of [
      '/files/../admin/secret',
      '/files/%2e%2e/admin/secret',
      '/files/.%2e/admin/secret',
      '/%2e/admin/secret',
      '/files/%00/secret',
      '/files/%5cadmin',
      '/files/..%2fadmin/secret',
      '/files/%2e%2e%2fadmin/secret',
      '/files/.%2e%2fadmin/secret',
    ]) {
      const ctx = createMockContext({ method: 'GET', path: rawPath });
      await handle(ctx);
      expect(ctx.status, rawPath).toBe(400);
    }

    for (const wireTarget of [
      'http://localhost/files/%00/secret',
      'http://localhost/files/%5cadmin',
      'http://localhost/files/%c0/secret',
    ]) {
      const res = await appFetch(app, new Request(wireTarget));
      expect(res.status, wireTarget).toBe(400);
    }

    const benign = await appFetch(app, new Request('http://localhost/files/v1..2/report%2F2026.pdf'));
    expect(benign.status).toBe(200);
    await expect(benign.json()).resolves.toEqual({ filePath: '/files/v1..2/report%2F2026.pdf' });

    await app.close();
  });

  it('flags encoded-slash-completed dot segments while allowing benign and double-encoded forms', () => {
    for (const rawPath of ['/files/..%2fadmin/secret', '/files/%2e%2e%2fadmin', '/files/.%2e%2fadmin']) {
      expect(hasUnsafeDotSeg(rawPath), rawPath).toBe(true);
    }
    expect(hasUnsafeDotSeg('/files/v1..2/report%2F2026.pdf')).toBe(false);
    expect(hasUnsafeDotSeg('/files/%252e%252fadmin')).toBe(false);
  });
});
