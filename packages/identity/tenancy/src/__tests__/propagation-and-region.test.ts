import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineTenancy, header, okTenant, subdomain } from '../index.js';
import {
  createTenantSigner,
  createTenantVerifier,
  packTenantEnvelope,
  trustSigned,
  unpackTenantEnvelope,
} from '../propagation.js';
import { createTestTenant } from '../testing.js';
import { MASKED, failure, fakeReq, run } from './_helpers.js';

const KEYS = {
  k1: 'super-secret-signing-key-1-at-least-32-bytes',
  k2: 'super-secret-signing-key-2-at-least-32-bytes',
};

describe('@nextrush/tenancy/propagation', () => {
  it('signs with kid rotation, verifies aud/iss/exp/clockSkew/regions, and enforces ReplayStore', async () => {
    let now = 1_700_000_000_000;
    const claimed = new Set<string>();
    const replayStore = {
      claim(jti: string) {
        if (claimed.has(jti)) return false;
        claimed.add(jti);
        return true;
      },
    };

    const signer = createTenantSigner({
      issuer: 'gateway',
      activeKeyId: 'k2',
      keys: KEYS,
      ttlMs: 60_000,
      clock: () => now,
    });
    const verifier = createTenantVerifier({
      audience: 'payroll-svc',
      allowedIssuers: ['gateway'],
      keys: KEYS,
      clockSkewMs: 5_000,
      allowedRegions: ['eu'],
      replayStore,
      clock: () => now,
    });

    const tenant = createTestTenant({
      tenantId: 'acme',
      path: [{ kind: 'company', id: 'c1' }],
      data: { plan: 'enterprise' },
      region: 'eu',
      cell: 'eu-cell-1',
      version: 3,
    });

    const token = await signer.sign(tenant, {
      audience: 'payroll-svc',
      jti: 'jti-1',
      sub: 'user-9',
    });
    expect(token.startsWith('v1.k2.')).toBe(true);

    const claims = await verifier.verify(token);
    expect(claims).toMatchObject({
      iss: 'gateway',
      aud: 'payroll-svc',
      tid: 'acme',
      path: [{ kind: 'company', id: 'c1' }],
      region: 'eu',
      cell: 'eu-cell-1',
      ver: 3,
      sub: 'user-9',
    });

    await expect(verifier.verify(token)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    await expect(verifier.verify(tampered)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    now += 70_000;
    await expect(verifier.verify(token)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    now = 1_700_000_000_000;
    const wrongAudToken = await signer.sign(tenant, { audience: 'other-svc', jti: 'jti-2' });
    await expect(verifier.verify(wrongAudToken)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    const wrongRegionTenant = createTestTenant({
      tenantId: 'us-co',
      data: {},
      region: 'us',
    });
    const wrongRegionToken = await signer.sign(wrongRegionTenant, {
      audience: 'payroll-svc',
      jti: 'jti-3',
    });
    await expect(verifier.verify(wrongRegionToken)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    const oversized = `v1.k2.${'a'.repeat(5_000)}.sig`;
    await expect(verifier.verify(oversized)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });
  });

  it('defaults trustSigned() to verify+load with ZERO fallback to subsequent selectors', async () => {
    let dbCalls = 0;
    const signer = createTenantSigner({
      issuer: 'gateway',
      activeKeyId: 'k1',
      keys: KEYS,
      ttlMs: 60_000,
    });
    const verifier = createTenantVerifier({
      audience: 'billing-svc',
      allowedIssuers: ['gateway'],
      keys: KEYS,
    });

    const tenancy = defineTenancy('billing-svc')
      .from(trustSigned(verifier), subdomain({ rootDomain: 'app.test' }))
      .regions('eu')
      .resolve(({ value }) => {
        dbCalls += 1;
        return okTenant(value, { fresh: true }, { region: 'eu', version: 4 });
      })
      .resolveScope(({ tenant, kind, value }) => [...tenant.path, { kind, id: value }])
      .build();

    const badReq = fakeReq({
      headers: { host: 'acme.app.test', 'x-tenant-token': 'v1.k1.bad.sig' },
    });
    await expect(run(tenancy.middleware(), badReq)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });
    expect(dbCalls).toBe(0);

    const validToken = await signer.sign(
      createTestTenant({
        tenantId: 'acme',
        path: [{ kind: 'company', id: 'c1' }],
        data: { stale: true },
        region: 'eu',
        version: 4,
      }),
      { audience: 'billing-svc' }
    );
    const okReq = fakeReq({ headers: { 'x-tenant-token': validToken } });
    await run(tenancy.middleware(), okReq);
    expect(dbCalls).toBe(1);
    expect(tenancy.require(okReq).data).toEqual({ fresh: true });
    expect(tenancy.require(okReq).path).toEqual([{ kind: 'company', id: 'c1' }]);
  });

  it('supports opt-in mode: "claims" validating signed data through schema with zero DB lookup', async () => {
    let dbCalls = 0;
    const signer = createTenantSigner({
      issuer: 'gateway',
      activeKeyId: 'k1',
      keys: KEYS,
      ttlMs: 60_000,
    });
    const verifier = createTenantVerifier({
      audience: 'read-svc',
      allowedIssuers: ['gateway'],
      keys: KEYS,
    });

    const tenancy = defineTenancy('read-svc')
      .from(trustSigned(verifier, { mode: 'claims' }))
      .schema(z.object({ plan: z.string() }))
      .resolve(() => {
        dbCalls += 1;
        return okTenant('x', { plan: 'db' });
      })
      .build();

    const token = await signer.sign(
      createTestTenant({ tenantId: 'acme', data: { plan: 'pro' }, version: 2 }),
      { audience: 'read-svc', includeData: true }
    );
    const req = fakeReq({ headers: { 'x-tenant-token': token } });
    await run(tenancy.middleware(), req);
    expect(dbCalls).toBe(0);
    expect(tenancy.require(req).data).toEqual({ plan: 'pro' });
  });

  it('enforces queue load() canonical path (409 TENANT_SCOPE_MOVED), minVersion (503 TENANT_STALE), and region/cell 421 vs masked 404', async () => {
    const tenancy = defineTenancy('worker')
      .from(header())
      .regions('eu')
      .cells('eu-cell-1')
      .resolve(({ value }) =>
        okTenant(value, {}, { region: value === 'us' ? 'us' : 'eu', cell: 'eu-cell-1', version: 2 })
      )
      .resolveScope(({ tenant, kind, value }) => {
        if (value === 'moved') return [...tenant.path, { kind, id: 'other-branch' }];
        return [...tenant.path, { kind, id: value }];
      })
      .build();

    const env = packTenantEnvelope(
      createTestTenant({
        tenantId: 'acme',
        path: [{ kind: 'branch', id: 'moved' }],
        data: {},
        region: 'eu',
        cell: 'eu-cell-1',
        version: 2,
      }),
      'job-actor'
    );
    const unpacked = unpackTenantEnvelope(env);
    expect(unpacked).toMatchObject({ v: 1, tenantId: 'acme', actorId: 'job-actor', version: 2 });

    await expect(
      tenancy.load(unpacked.tenantId, { path: unpacked.path, minVersion: unpacked.version, actorId: unpacked.actorId })
    ).rejects.toMatchObject({ status: 409, code: 'TENANT_SCOPE_MOVED' });

    await expect(tenancy.load('acme', { minVersion: 9 })).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_STALE',
    });

    await expect(tenancy.load('us')).rejects.toMatchObject({
      status: 421,
      code: 'TENANT_WRONG_REGION',
    });

    const masked = defineTenancy('masked-worker')
      .from(header())
      .regions('eu')
      .denyMode('404')
      .resolve(({ value }) => okTenant(value, {}, { region: 'us' }))
      .build();

    expect(await failure(() => masked.load('us'))).toMatchObject(MASKED);
  });

  it('returns 409 TENANT_SCOPE_MOVED when a parent scope changed in load(), requires jti for replayStore, and rejects claims tokens without data', async () => {
    const tenancyParent = defineTenancy('parent-move')
      .from(header())
      .resolve(({ value }) =>
        okTenant(value, {}, { path: [{ kind: 'company', id: 'old' }], version: 1 })
      )
      .resolveScope(() => [{ kind: 'company', id: 'new' }])
      .build();

    await expect(
      tenancyParent.load('acme', { path: [{ kind: 'company', id: 'old' }] })
    ).rejects.toMatchObject({ status: 409, code: 'TENANT_SCOPE_MOVED' });

    const seen = new Set<string>();
    const replayStore = {
      claim(jti: string) {
        if (seen.has(jti)) return false;
        seen.add(jti);
        return true;
      },
    };
    const signer = createTenantSigner({
      issuer: 'gateway',
      activeKeyId: 'k1',
      keys: KEYS,
      ttlMs: 60_000,
    });
    const verifier = createTenantVerifier({
      audience: 'svc',
      allowedIssuers: ['gateway'],
      keys: KEYS,
      replayStore,
    });

    const autoJtiToken = await signer.sign(createTestTenant({ tenantId: 'acme', data: {} }), {
      audience: 'svc',
    });
    const first = await verifier.verify(autoJtiToken);
    expect(typeof first.jti).toBe('string');
    await expect(verifier.verify(autoJtiToken)).rejects.toMatchObject({
      status: 401,
      code: 'TENANT_TOKEN_INVALID',
    });

    const noDataToken = await signer.sign(createTestTenant({ tenantId: 'acme', data: { x: 1 } }), {
      audience: 'svc',
    });
    const claimsTenancy = defineTenancy('claims-nodata')
      .from(trustSigned(verifier, { mode: 'claims' }))
      .resolve(() => okTenant('x', {}))
      .build();
    await expect(
      run(claimsTenancy.middleware(), fakeReq({ headers: { 'x-tenant-token': noDataToken } }))
    ).rejects.toMatchObject({ status: 401, code: 'TENANT_TOKEN_INVALID' });
  });
});
