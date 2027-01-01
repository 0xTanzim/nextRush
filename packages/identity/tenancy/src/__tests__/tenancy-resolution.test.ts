import { describe, expect, it } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  TENANT_CONTEXT_KEY,
  defineTenancy,
  getTenant,
  header,
  okTenant,
  subdomain,
  tenantDenied,
  tenantNotFound,
  type TenantEvent,
} from '../index.js';
import { INVALID_CONFIG, MASKED, NOT_FOUND, failure, fakeReq, headerReq, run, serve, thrown, withTenant } from './_helpers.js';

describe('tenancy resolution, skip, optional, denyMode, and admission', () => {
  it('fails cleanly on invalid builder configuration', () => {
    expect(thrown(() => defineTenancy('bad name'))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => defineTenancy().build())).toMatchObject(INVALID_CONFIG);
    expect(
      thrown(() =>
        defineTenancy()
          .resolve(() => okTenant('a', {}))
          .build()
      )
    ).toMatchObject(INVALID_CONFIG);
    expect(
      thrown(() =>
        defineTenancy()
          .from(header('x-tenant-id'), header('x-tenant-id'))
          .resolve(() => okTenant('a', {}))
          .build()
      )
    ).toMatchObject(INVALID_CONFIG);
    expect(
      thrown(() =>
        defineTenancy()
          .from(header())
          .skip('/health/../secret')
          .resolve(() => okTenant('a', {}))
          .build()
      )
    ).toMatchObject(INVALID_CONFIG);
  });

  it('skips exact paths and only opted-in descendants', async () => {
    const tenancy = defineTenancy('skip-test')
      .from(header())
      .skip('/health', '/webhooks/*', (req) => req.method === 'OPTIONS')
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    const fetchApp = serve(tenancy.middleware());
    expect((await fetchApp('/health')).status).toBe(200);
    expect((await fetchApp('/health/deep')).status).toBe(404);
    expect((await fetchApp('/webhooks')).status).toBe(404);
    expect((await fetchApp('/webhooks/stripe')).status).toBe(200);
    expect((await fetchApp('/webhooks-evil')).status).toBe(404);
    expect((await fetchApp('/', withTenant('acme'))).status).toBe(200);
  });

  it('supports optional mode and masks denials identically to unknown tenants under denyMode 404', async () => {
    const tenancy = defineTenancy('mask-test')
      .from(header())
      .denyMode('404')
      .regions('eu')
      .resolve(({ value }) => {
        if (value === 'missing') return tenantNotFound();
        if (value === 'suspended') return tenantDenied('TENANT_SUSPENDED', 423);
        if (value === 'wrong-region') return okTenant(value, {}, { region: 'us' });
        return okTenant(value, {}, { region: 'eu' });
      })
      .build();

    const fetchApp = serve(tenancy.middleware());
    const bodies = await Promise.all(
      ['missing', 'suspended', 'wrong-region'].map(async (id) =>
        (await fetchApp('/', withTenant(id))).text()
      )
    );
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0] ?? '')).toMatchObject(MASKED);

    const optApp = serve(tenancy.middleware({ optional: true }));
    const res = await optApp('/');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tenantId: null });
  });

  it('supports synchronous and async admit() accepting true or tenantDenied()', async () => {
    const events: TenantEvent[] = [];
    const tenancy = defineTenancy('admit-test')
      .from(header())
      .resolve(({ value }) => okTenant(value, { maintenance: value === 'maint' }))
      .admit((tenant, req) => {
        if (tenant.data.maintenance) return tenantDenied('TENANT_MAINTENANCE', 503);
        if (req.method === 'POST') return Promise.resolve(tenantDenied('READ_ONLY', 403));
        return true;
      })
      .onEvent((event) => {
        events.push(event);
      })
      .build();

    const fetchApp = serve(tenancy.middleware());
    expect((await fetchApp('/', withTenant('acme'))).status).toBe(200);
    const maint = await fetchApp('/', withTenant('maint'));
    expect(maint.status).toBe(503);
    expect(await maint.json()).toMatchObject({ code: 'TENANT_MAINTENANCE' });
    const ro = await fetchApp('/', withTenant('acme', 'POST'));
    expect(ro.status).toBe(403);
    expect(await ro.json()).toMatchObject({ code: 'READ_ONLY' });
    expect(events.some((e) => e.stage === 'admit' && e.code === 'READ_ONLY')).toBe(true);
  });

  it('returns 404 when absent in required mode and rejects foreign tampered tenant state', async () => {
    const tenancy = defineTenancy('absent-test')
      .from(subdomain({ rootDomain: 'app.test' }))
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    expect(await failure(() => run(tenancy.middleware(), fakeReq({ headers: { host: 'app.test' } })))).toMatchObject(
      NOT_FOUND
    );

    const req = headerReq('acme');
    req.state[TENANT_CONTEXT_KEY] = { tenantId: 'evil', path: [], data: {} };
    expect(getTenant(req)).toBeUndefined();
    expect(
      await failure(() => tenancy.middleware()(req as unknown as Context, () => Promise.resolve()))
    ).toMatchObject({
      status: 500,
      code: 'TENANT_STATE_CONFLICT',
    });
  });

  it('re-enters same instance cleanly for identical selection and rejects divergent selection', async () => {
    const tenancy = defineTenancy('reenter')
      .from(header())
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    const req = headerReq('acme');
    await run(tenancy.middleware(), req);
    expect(await run(tenancy.middleware(), req)).toBe(1);

    const changed = fakeReq({ headers: { 'x-tenant-id': 'other' } });
    Object.defineProperty(changed, 'state', { value: req.state });
    expect(await failure(() => run(tenancy.middleware(), changed))).toMatchObject({
      status: 500,
      code: 'TENANT_STATE_CONFLICT',
    });
  });
});
