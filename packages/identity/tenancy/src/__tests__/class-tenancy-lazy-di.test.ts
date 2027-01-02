import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  Controller,
  Get,
  Module,
  ROUTE_CONTEXT,
  UseGuard,
  createToken,
  registerModule,
} from '@nextrush/class';
import { header, okTenant, tenantNotFound } from '../index.js';
import { defineClassTenancy } from '../class.js';

describe('defineClassTenancy with lazy: true singleton DI dependencies', () => {
  it('succeeds on registerModule + init() without eagerly triggering lazy DB_CLIENT, then resolves on first tenant request', async () => {
    interface LazyDb {
      findTenant: (slug: string) => { id: string; plan: string } | null;
    }
    const LAZY_DB = createToken<LazyDb>('LAZY_DB');
    let dbCalls = 0;

    const tenancy = defineClassTenancy('schoolos-lazy')
      .from(header('x-tenant-slug'))
      .inject(LAZY_DB)
      .resolve((db) => ({ value }) => {
        const row = db.findTenant(value);
        return row ? okTenant(row.id, { plan: row.plan }) : tenantNotFound();
      })
      .build();

    @Module({
      providers: [
        {
          provide: LAZY_DB,
          lazy: true,
          useFactory: () => {
            dbCalls++;
            return {
              findTenant: (slug: string) =>
                slug === 'acme' ? { id: 'tenant-acme', plan: 'pro' } : null,
            };
          },
        },
      ],
      exports: [LAZY_DB],
    })
    class CoreModule {}

    @Controller('/dashboard')
    @UseGuard(tenancy.Guard)
    class DashboardController {
      @Get('/')
      show(@tenancy.CurrentTenant() tenant: { tenantId: string; data: { plan: string } }) {
        return { tenantId: tenant.tenantId, plan: tenant.data.plan };
      }
    }

    @Module({
      imports: [CoreModule, tenancy.module({ imports: [CoreModule] })],
      controllers: [DashboardController],
    })
    class AppModule {}

    const app = createApp({ router: createRouter() });
    const reg = registerModule(app, AppModule, { prefix: '/api' });

    expect(dbCalls).toBe(0);
    await expect(reg.init()).resolves.toBeUndefined();
    expect(dbCalls).toBe(0);

    const handler = toFetchHandler(app);
    const res = await handler(
      new Request('http://localhost/api/dashboard', {
        headers: { 'x-tenant-slug': 'acme' },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tenantId: 'tenant-acme', plan: 'pro' });
    expect(dbCalls).toBe(1);
  });

  it('still rejects request-scoped dependencies in .inject() during init()', async () => {
    const tenancy = defineClassTenancy('schoolos-req-dep')
      .from(header('x-tenant-slug'))
      .inject(ROUTE_CONTEXT)
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    @Controller('/items')
    @UseGuard(tenancy.Guard)
    class ItemsController {
      @Get('/')
      list() {
        return { ok: true };
      }
    }

    @Module({
      imports: [tenancy.module()],
      controllers: [ItemsController],
    })
    class BadAppModule {}

    const app = createApp({ router: createRouter() });
    const reg = registerModule(app, BadAppModule);
    await expect(reg.init()).rejects.toThrow(/singleton-scoped/i);
  });

  it('rejects spoofed x-tenant-id header when HTTP/2 Cookie array carries a matching cookie', () => {
    const sel = header('x-tenant-id', { forbidWhenCookiePresent: ['session'] });
    expect(() =>
      sel.select({
        method: 'GET',
        path: '/api',
        params: {},
        query: {},
        headers: {
          'x-tenant-id': 'tenant-a',
          cookie: ['theme=dark', 'session=abc'],
        },
        state: {},
      }),
    ).toThrow(/cookie/i);

    expect(
      sel.select({
        method: 'GET',
        path: '/api',
        params: {},
        query: {},
        headers: {
          'x-tenant-id': 'tenant-a',
          cookie: ['theme=dark'],
        },
        state: {},
      }),
    ).toEqual({ source: 'header:x-tenant-id', value: 'tenant-a' });

    const selAll = header('x-tenant-id', { forbidWhenCookiePresent: true });
    expect(() =>
      selAll.select({
        method: 'GET',
        path: '/api',
        params: {},
        query: {},
        headers: {
          'x-tenant-id': 'tenant-a',
          cookie: ['any=1'],
        },
        state: {},
      }),
    ).toThrow(/cookie/i);

    expect(() => header('x-tenant-id', { forbidWhenCookiePresent: [] })).toThrow(
      /non-empty string prefix array/i,
    );
    expect(() => header('x-tenant-id', { forbidWhenCookiePresent: [''] })).toThrow(
      /non-empty strings/i,
    );
  });
});
