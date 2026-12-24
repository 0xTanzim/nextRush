import type { CompiledRouteIR, HttpMethod, RouteMetadata } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { generateDocument } from '../generate.js';

function route(def: {
  method: HttpMethod;
  path: string;
  metadata?: RouteMetadata;
  isAnyMethod?: boolean;
}): CompiledRouteIR {
  const handler = () => undefined;
  return {
    id: 2,
    method: def.method,
    pattern: def.path,
    staticSegments: [],
    params: [],
    isWildcard: false,
    allowHeader: def.method,
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [],
    handler,
    autoHead: false,
    ...(def.metadata !== undefined ? { metadata: def.metadata } : {}),
    ...(def.isAnyMethod !== undefined ? { isAnyMethod: def.isAnyMethod } : {}),
  };
}

describe('generateDocument — no internal-detail leakage (audit-unreviewed-security-surface, 6.1/6.2)', () => {
  it('the generated document never contains process.env values, even when routes/metadata are silent about them', async () => {
    const sentinel = `AUDIT_SENTINEL_${Math.random().toString(36).slice(2)}`;
    process.env['AUDIT_LEAK_PROBE'] = sentinel;
    try {
      const doc = await generateDocument(
        [route({ method: 'GET', path: '/health' }), route({ method: 'POST', path: '/users' })],
        { info: { title: 'API', version: '1.0.0' } }
      );
      expect(JSON.stringify(doc)).not.toContain(sentinel);
    } finally {
      delete process.env['AUDIT_LEAK_PROBE'];
    }
  });

  it('the generated document never contains an absolute filesystem path (cwd/dirname-shaped strings)', async () => {
    const doc = await generateDocument(
      [route({ method: 'GET', path: '/users/:id' }), route({ method: 'GET', path: '/reports' })],
      {}
    );
    const serialized = JSON.stringify(doc);
    expect(serialized).not.toMatch(/[A-Za-z]:\\\\/);
    expect(process.cwd()).not.toBe('/');
    expect(serialized).not.toContain(process.cwd());
  });

  it('only route.pattern, route.metadata, and the schema conversion output ever reach the document — an unexpected CompiledRouteIR field is never surfaced', async () => {
    const routeWithExtraField = {
      ...route({ method: 'GET', path: '/x' }),
      __internalHandlerFilePath: '/home/ci-runner/app/src/routes/x.ts',
    } as unknown as CompiledRouteIR;

    const doc = await generateDocument([routeWithExtraField], {});
    expect(JSON.stringify(doc)).not.toContain('__internalHandlerFilePath');
    expect(JSON.stringify(doc)).not.toContain('ci-runner');
  });

  it('rejects CSP nonce containing whitespace, quotes, semicolons, or control chars', async () => {
    const { openapi } = await import('../index');
    const mw = openapi({
      info: { title: 'Test API', version: '1.0.0' },
      router: { compileRoutes: () => [] },
      getNonce: () => "abc'; script-src 'unsafe-inline",
    });

    const headers: Record<string, string> = {};
    const ctx = {
      method: 'GET',
      path: '/docs',
      headers: {},
      set(name: string, val: string) {
        headers[name] = val;
      },
      html() {},
    } as unknown as import('@nextrush/types').Context;

    expect(() => mw(ctx, async () => undefined)).toThrow(/nonce/i);
    expect(headers['Content-Security-Policy']).toBeUndefined();
  });
});
