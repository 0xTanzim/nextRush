import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { AUTH_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { ScopeNode } from '@nextrush/types';
import { createTenantResourcePool, defineTenancy, header, okTenant } from '../index.js';
import { createTestTenant } from '../testing.js';

describe('tenancy grant path containment, load cache keys, and pool LRU leases', () => {
  it('rejects path-scoped grants on sibling and root ambient paths in findAuthMismatch and narrow()', async () => {
    const erp = defineTenancy('erp-grant-path')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(({ value }) => okTenant(value, { secret: 'root-secret' }))
      .resolveScope(({ tenant, kind, value }) => [...tenant.path, { kind, id: value }])
      .build();

    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    const compAGrant = Object.freeze({
      status: 'authenticated',
      grants: Object.freeze([
        Object.freeze({
          tenantId: 'acme',
          path: Object.freeze([{ kind: 'company', id: 'comp-a' }]),
          roles: Object.freeze(['HR']),
          permissions: Object.freeze([]),
          inherit: true,
        }),
      ]),
    });

    router.get(
      '/root',
      (ctx, next) => {
        Object.defineProperty(ctx.state, AUTH_CONTEXT_KEY, {
          value: compAGrant,
          enumerable: false,
          configurable: true,
        });
        return next();
      },
      erp.middleware(),
      (ctx) => ctx.json({ data: erp.require(ctx).data })
    );

    router.get(
      '/narrow/:companyId',
      (ctx, next) => {
        Object.defineProperty(ctx.state, AUTH_CONTEXT_KEY, {
          value: compAGrant,
          enumerable: false,
          configurable: true,
        });
        return next();
      },
      erp.middleware(),
      erp.narrow('company', 'companyId'),
      (ctx) => ctx.json({ path: erp.require(ctx).path })
    );

    app.route('/', router);
    const handler = toFetchHandler(app);

    const rootRes = await handler(
      new Request('http://localhost/root', { headers: { 'x-tenant-id': 'acme' } })
    );
    expect(rootRes.status).toBe(403);

    const siblingRes = await handler(
      new Request('http://localhost/narrow/comp-b', { headers: { 'x-tenant-id': 'acme' } })
    );
    expect(siblingRes.status).toBe(403);
  });

  it('isolates cached load(tenantId, { path }) entries by canonical path', async () => {
    let resolveCalls = 0;
    const tenancy = defineTenancy('load-path-cache')
      .from(header('x-tenant-id'))
      .scopes('company')
      .cache({ ttlMs: 60_000 })
      .resolve(({ value, path }) => {
        resolveCalls++;
        const companyId = path?.[0]?.id ?? 'root';
        return okTenant(value, { secret: `data-for-${companyId}` });
      })
      .resolveScope(({ tenant, kind, value }) => [...tenant.path, { kind, id: value }])
      .build();

    const compA: ScopeNode<'company'> = { kind: 'company', id: 'comp-a' };
    const compB: ScopeNode<'company'> = { kind: 'company', id: 'comp-b' };

    const a = await tenancy.load('acme', { path: [compA] });
    const b = await tenancy.load('acme', { path: [compB] });

    expect(a.data).toEqual({ secret: 'data-for-comp-a' });
    expect(b.data).toEqual({ secret: 'data-for-comp-b' });
    expect(resolveCalls).toBe(2);
  });

  it('skips LRU eviction for entries with active leases and reuses them', async () => {
    const tenancy = defineTenancy('pool-lru-leases')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    const created: string[] = [];
    const disposed: string[] = [];
    let counter = 0;

    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      maxLiveEntries: 2,
      key: (tenant) => tenant.tenantId,
      create: (tenant) => {
        const id = `${tenant.tenantId}:${counter++}`;
        created.push(id);
        return { id };
      },
      dispose: (resource) => {
        disposed.push(resource.id);
      },
    });

    const tenantA = createTestTenant({ tenantId: 'a', data: {} });
    const tenantB = createTestTenant({ tenantId: 'b', data: {} });

    let releaseA!: () => void;
    const holdA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    const firstA = pool.use(tenantA, async (resA) => {
      await holdA;
      return resA.id;
    });

    await new Promise((resolve) => setTimeout(resolve, 5));
    const bId = await pool.use(tenantB, (resB) => resB.id);
    const secondAId = await pool.use(tenantA, (resA) => resA.id);

    releaseA();
    const firstAId = await firstA;

    expect(firstAId).toBe('a:0');
    expect(bId).toBe('b:1');
    expect(secondAId).toBe('a:0');
    expect(created).toEqual(['a:0', 'b:1']);
    await pool.close();
    expect(disposed).toContain('a:0');
    expect(disposed).toContain('b:1');
  });
});
