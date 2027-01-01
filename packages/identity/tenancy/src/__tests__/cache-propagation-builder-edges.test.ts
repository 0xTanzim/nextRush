import { describe, expect, it, vi } from 'vitest';
import { defineTenancy } from '../builder.js';
import { createL2Coordinator, createMemoryCache, createRawEnvelope, parseRawEnvelope } from '../cache.js';
import {
  createTenantSigner,
  createTenantVerifier,
  packTenantEnvelope,
  trustSigned,
  unpackTenantEnvelope,
} from '../propagation.js';
import { NextRushError } from '@nextrush/errors';
import { AUTH_CONTEXT_KEY, AUTH_REBIND_HOOK_KEY, TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import { findAuthMismatch, getTenant, rebindAuthIfPresent, rebindAuthOnEnter, requireTenant } from '../context.js';
import {
  abortedError,
  admissionFailedError,
  immutableError,
  isTenantError,
  overloadedError,
  refConflictError,
  resolverTimeoutError,
  staleAbandonedError,
  staleTenantError,
  wrongCellError,
  wrongRegionError,
} from '../errors.js';
import { customDomain, header, pathParam, pathSegment, subdomain } from '../selectors.js';
import { createMemoryTenantStore, createTestTenant } from '../testing.js';

const SECRET_KEY = 'super-secret-hmac-key-at-least-32-bytes!';
const OWNER = Object.freeze({ name: 'test-owner', masked: false });

describe('tenancy cache and L2 coordinator edge contracts', () => {
  it('validates memory cache configuration and handles LRU, expiry, negative TTL, and invalidation', () => {
    expect(createMemoryCache(undefined)).toBeUndefined();
    expect(() => createMemoryCache(null as never)).toThrow();
    expect(() => createMemoryCache({ ttlMs: 0 })).toThrow();
    expect(() => createMemoryCache({ ttlMs: 100, negativeTtlMs: -1 })).toThrow();
    expect(() => createMemoryCache({ ttlMs: 100, clock: 'bad' as never })).toThrow();
    expect(() => createMemoryCache({ ttlMs: 100, onInvalidate: 'bad' as never })).toThrow();

    let now = 1_000;
    const cache = createMemoryCache({
      ttlMs: 50,
      negativeTtlMs: 20,
      maxEntries: 1,
      maxScopeEntries: 1,
      clock: () => now,
    })!;

    const t1 = createTestTenant({ tenantId: 't1', data: { ok: true } });
    const t2 = createTestTenant({ tenantId: 't2', data: { ok: true } });
    cache.set('k1', { status: 'ok', tenant: t1 });
    cache.set('k1', { status: 'ok', tenant: t1 });
    expect(cache.getSync('k1')?.status).toBe('ok');

    cache.set('k2', { status: 'ok', tenant: t2 });
    expect(cache.getSync('k1')).toBeUndefined();
    expect(cache.getSync('k2')?.status).toBe('ok');

    cache.set('k2', { status: 'not_found' });
    expect(cache.getSync('k2')?.status).toBe('not_found');
    now += 25;
    expect(cache.getSync('k2')).toBeUndefined();

    cache.setScope('s1', 't1', [{ kind: 'org', id: 'o1' }]);
    cache.setScope('s2', 't2', [{ kind: 'org', id: 'o2' }]);
    expect(cache.getScopeSync('s1')).toBeUndefined();
    expect(cache.getScopeSync('s2')).toHaveLength(1);
    now += 60;
    expect(cache.getScopeSync('s2')).toBeUndefined();

    cache.set('k3', { status: 'ok', tenant: t1 });
    cache.setScope('s3', 't1', [{ kind: 'org', id: 'o3' }]);
    cache.invalidateLocal('missing');
    cache.invalidateLocal('t1');
    expect(cache.getSync('k3')).toBeUndefined();
    expect(cache.getScopeSync('s3')).toBeUndefined();
    cache.invalidateLocal(undefined);
  });

  it('rejects malformed raw envelopes and coordinates L2 store error policies', async () => {
    expect(parseRawEnvelope('{bad')).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 2, tenantId: 't1', path: [] }))).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 1, tenantId: '', path: [] }))).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 1, tenantId: 't1', path: 'bad' }))).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 1, tenantId: 't1', path: [], region: 'bad region' }))).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 1, tenantId: 't1', path: [], cell: 'bad cell' }))).toBeUndefined();
    expect(parseRawEnvelope(JSON.stringify({ v: 1, tenantId: 't1', path: [], version: -1 }))).toBeUndefined();

    const env = createRawEnvelope('t1', [{ kind: 'org', id: 'o1' }], { ok: true }, {
      region: 'us',
      cell: 'c1',
      version: 2,
    });
    expect(parseRawEnvelope(JSON.stringify(env))?.version).toBe(2);

    expect(createL2Coordinator(undefined, undefined, undefined)).toBeUndefined();
    expect(() => createL2Coordinator(null as never, undefined, undefined)).toThrow();
    expect(() => createL2Coordinator({ namespace: 'x' } as never, undefined, undefined)).toThrow();
    const store = createMemoryTenantStore({ namespace: 'erp:v1' });
    expect(() => createL2Coordinator({ ...store, namespace: '' }, undefined, undefined)).toThrow();
    expect(() => createL2Coordinator(store, { onStoreError: 'bad' as never }, undefined)).toThrow();
    expect(() => createL2Coordinator(store, { ttlMs: 0 }, undefined)).toThrow();
    expect(() => createL2Coordinator(store, { onInvalidate: 'bad' as never }, undefined)).toThrow();

    const onError = vi.fn();
    const bypass = createL2Coordinator(store, { onStoreError: 'bypass-to-resolve' }, 1000)!;
    const closed = createL2Coordinator(store, { onStoreError: 'fail-closed' }, 1000)!;

    await bypass.set('k1', 't1', env, onError);
    expect((await bypass.get('k1', OWNER, undefined, onError))?.status).toBe('ok');
    expect(
      await bypass.get('k1', OWNER, async () => {
        throw new Error('schema fail');
      }, onError)
    ).toBeUndefined();
    await store.set('erp%3Av1:bad', '{bad', { ttlMs: 1000, tenantId: 't1' });
    expect(await bypass.get('bad', OWNER, undefined, onError)).toBeUndefined();
    await bypass.invalidate('t1');
    await bypass.invalidate(undefined);

    store.setError(new Error('redis down'));
    expect(await bypass.get('k1', OWNER, undefined, onError)).toBeUndefined();
    await expect(closed.get('k1', OWNER, undefined, onError)).rejects.toThrow();
    await bypass.set('k1', 't1', env, onError);
    await expect(closed.set('k1', 't1', env, onError)).rejects.toThrow();
    await expect(bypass.invalidate('t1')).rejects.toThrow();
    expect(onError).toHaveBeenCalled();
  });
});

describe('tenant propagation signer, verifier, and queue envelope edge contracts', () => {
  it('validates signer/verifier config and rejects tampered or invalid tokens', async () => {
    expect(() =>
      createTenantSigner({ issuer: '', activeKeyId: 'k1', keys: { k1: SECRET_KEY }, ttlMs: 1000 })
    ).toThrow();
    expect(() =>
      createTenantSigner({ issuer: 'iss', activeKeyId: '', keys: { k1: SECRET_KEY }, ttlMs: 1000 })
    ).toThrow();
    expect(() =>
      createTenantSigner({ issuer: 'iss', activeKeyId: 'missing', keys: { k1: SECRET_KEY }, ttlMs: 1000 })
    ).toThrow();
    expect(() =>
      createTenantSigner({ issuer: 'iss', activeKeyId: 'k1', keys: { k1: SECRET_KEY }, ttlMs: 0 })
    ).toThrow();
    expect(() =>
      createTenantVerifier({ audience: '', allowedIssuers: ['iss'], keys: { k1: SECRET_KEY } })
    ).toThrow();
    expect(() =>
      createTenantVerifier({ audience: 'aud', allowedIssuers: [], keys: { k1: SECRET_KEY } })
    ).toThrow();

    const shortSigner = createTenantSigner({
      issuer: 'iss',
      activeKeyId: 'k1',
      keys: { k1: 'short' },
      ttlMs: 60_000,
    });
    const tenant = createTestTenant({
      tenantId: 't1',
      data: { role: 'admin' },
      region: 'us',
      cell: 'c1',
      version: 3,
    });
    await expect(shortSigner.sign(tenant, { audience: '' })).rejects.toThrow();
    await expect(shortSigner.sign(tenant, { audience: 'aud' })).rejects.toThrow(/16 bytes/);

    let now = 1_700_000_000_000;
    const signer = createTenantSigner({
      issuer: 'svc-a',
      activeKeyId: 'k1',
      keys: { k1: SECRET_KEY },
      ttlMs: 60_000,
      clock: () => now,
    });
    const claimed = new Set<string>();
    const verifier = createTenantVerifier({
      audience: 'svc-b',
      allowedIssuers: ['svc-a'],
      allowedRegions: ['us'],
      keys: { k1: SECRET_KEY },
      clock: () => now,
      replayStore: {
        claim: (jti) => {
          if (claimed.has(jti)) return false;
          claimed.add(jti);
          return true;
        },
      },
    });

    const token = await signer.sign(tenant, {
      audience: 'svc-b',
      jti: 'jti-1',
      sub: 'user-1',
      includeData: true,
    });
    const claims = await verifier.verify(token);
    expect(claims.tid).toBe('t1');
    expect(claims.sub).toBe('user-1');
    expect(claims.region).toBe('us');
    expect(claims.cell).toBe('c1');
    expect(claims.ver).toBe(3);

    await expect(verifier.verify(token)).rejects.toThrow(/replay/i);
    await expect(verifier.verify('')).rejects.toThrow();
    await expect(verifier.verify('bad')).rejects.toThrow();
    await expect(verifier.verify('v1.bad!kid.abc.def')).rejects.toThrow();
    await expect(verifier.verify('v1.unknown.abc.def')).rejects.toThrow(/Unknown signing key/);
    await expect(verifier.verify('v1.k1.$$$.$$$')).rejects.toThrow(/base64url/);
    await expect(verifier.verify(`${token}x`)).rejects.toThrow();

    const oversized = 'a'.repeat(5_000);
    await expect(verifier.verify(oversized)).rejects.toThrow(/maximum size/);

    const otherRegionToken = await signer.sign(
      createTestTenant({ tenantId: 't2', region: 'eu' }),
      { audience: 'svc-b', jti: 'jti-2' }
    );
    await expect(verifier.verify(otherRegionToken)).rejects.toThrow(/region/i);

    now += 120_000;
    const expiredCheck = await signer.sign(tenant, { audience: 'svc-b', jti: 'jti-3' });
    now -= 200_000;
    await expect(verifier.verify(expiredCheck)).rejects.toThrow(/expired|not yet valid/i);
  });

  it('validates trustSigned selector options and pack/unpack queue envelopes', () => {
    const verifier = createTenantVerifier({
      audience: 'aud',
      allowedIssuers: ['iss'],
      keys: { k1: SECRET_KEY },
    });
    expect(() => trustSigned(verifier, { header: 'bad header' })).toThrow();
    expect(() => trustSigned(verifier, { mode: 'invalid' as never })).toThrow();
    expect(() => trustSigned(verifier, { name: '' as never })).toThrow();

    const selector = trustSigned(verifier, { header: 'x-tenant-token', mode: 'load' });
    expect(selector.select({ method: 'GET', path: '/', headers: {}, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(() =>
      selector.select({
        method: 'GET',
        path: '/',
        headers: { 'x-tenant-token': 'not-a-token' },
        query: {},
        params: {}, state: {},
      })
    ).toThrow();
    expect(() =>
      selector.select({
        method: 'GET',
        path: '/',
        headers: { 'x-tenant-token': 'a'.repeat(5000) },
        query: {},
        params: {}, state: {},
      })
    ).toThrow();

    const tenant = createTestTenant({
      tenantId: 't1',
      region: 'us',
      cell: 'c1',
      version: 2,
    });
    const packed = packTenantEnvelope(tenant, 'actor-1');
    expect(unpackTenantEnvelope(packed)).toEqual(packed);

    expect(() => packTenantEnvelope(tenant, '')).toThrow();
    expect(() => unpackTenantEnvelope(null)).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: '', path: [] })).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: 't1', path: 'bad' })).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: 't1', path: [], version: -1 })).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: 't1', path: [], region: 'bad region' })).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: 't1', path: [], cell: 'bad cell' })).toThrow();
    expect(() => unpackTenantEnvelope({ v: 1, tenantId: 't1', path: [], actorId: '' })).toThrow();
  });
});

describe('defineTenancy builder validation edge contracts', () => {
  it('rejects invalid builder arguments and missing resolve()', () => {
    expect(() => defineTenancy().scopes('bad scope')).toThrow();
    expect(() => defineTenancy().regions('bad region')).toThrow();
    expect(() => defineTenancy().cells('bad cell')).toThrow();
    expect(() => defineTenancy().schema({} as never)).toThrow();
    expect(() => defineTenancy().resolve(null as never)).toThrow();
    expect(() => defineTenancy().resolveScope(null as never)).toThrow();
    expect(() => defineTenancy().admit(null as never)).toThrow();
    expect(() => defineTenancy().cache(null as never)).toThrow();
    expect(() => defineTenancy().cacheStore(null as never)).toThrow();
    expect(() => defineTenancy().limits(null as never)).toThrow();
    expect(() => defineTenancy().denyMode('500' as never)).toThrow();
    expect(() => defineTenancy().onEvent(null as never)).toThrow();
    expect(() => defineTenancy('no-resolve').build()).toThrow(/resolve\(\)/);
    expect(() =>
      defineTenancy('bad-timeout')
        .from(header('x-tenant'))
        .resolve(() => ({ status: 'not_found' }))
        .limits({ timeoutMs: 0 })
        .build()
    ).toThrow(/timeoutMs/);
  });
});

describe('selector host, header, and validation edge contracts', () => {
  it('handles IPv4/IPv6 hosts, invalid ports, header mismatches, and nested/reserved subdomains', () => {
    const sub = subdomain({
      rootDomain: 'example.com',
      allowNestedSubdomains: true,
      trustProxy: true,
      reserved: ['admin'],
    });

    expect(sub.select({ method: 'GET', path: '/', headers: { host: 'acme.example.com' }, query: {}, params: {}, state: {} })?.value).toBe('acme');
    expect(sub.select({ method: 'GET', path: '/', headers: { 'x-forwarded-host': 'sub.acme.example.com:8443' }, query: {}, params: {}, state: {} })?.value).toBe('sub.acme');
    expect(sub.select({ method: 'GET', path: '/', headers: { host: 'admin.example.com' }, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(sub.select({ method: 'GET', path: '/', headers: { host: '127.0.0.1:3000' }, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(sub.select({ method: 'GET', path: '/', headers: { host: '[::1]:3000' }, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(sub.select({ method: 'GET', path: '/', headers: { host: '[::1]' }, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(sub.select({ method: 'GET', path: '/', headers: {}, query: {}, params: {}, state: {}, url: 'https://raw.example.com/a' })?.value).toBe('raw');
    expect(
      sub.select({
        method: 'GET',
        path: '/',
        headers: {},
        query: {},
        params: {}, state: {},
        raw: { req: { url: 'https://inner.example.com/a' } },
      })?.value
    ).toBe('inner');

    expect(() => sub.select({ method: 'GET', path: '/', headers: { host: '[::1' }, query: {}, params: {}, state: {} })).toThrow();
    expect(() => sub.select({ method: 'GET', path: '/', headers: { host: '[::1]:99999' }, query: {}, params: {}, state: {} })).toThrow();
    expect(() => sub.select({ method: 'GET', path: '/', headers: { host: 'acme.example.com:0' }, query: {}, params: {}, state: {} })).toThrow();
    expect(() =>
      sub.select({
        method: 'GET',
        path: '/',
        headers: { host: 'a.example.com', Host: 'b.example.com' },
        query: {},
        params: {}, state: {},
      })
    ).toThrow();
    expect(() =>
      sub.select({
        method: 'GET',
        path: '/',
        headers: { host: 'a.example.com' },
        get: (name) => (name === 'host' ? 'b.example.com' : undefined),
        query: {},
        params: {}, state: {},
      })
    ).toThrow();
    expect(() =>
      sub.select({
        method: 'GET',
        path: '/',
        headers: {},
        get: () => 123 as never,
        query: {},
        params: {}, state: {},
      })
    ).toThrow();

    expect(() => subdomain({ rootDomain: 'localhost' })).toThrow();
    expect(() => subdomain({ rootDomain: 'example.com', reserved: ['bad label!'] })).toThrow();
    expect(() => subdomain({ rootDomain: 'example.com', name: '' as never })).toThrow();
    expect(
      customDomain({ ignoreDomains: ['example.com'] }).select({
        method: 'GET',
        path: '/',
        headers: { host: 'app.example.com' },
        query: {},
        params: {}, state: {},
      })
    ).toBeUndefined();
    expect(() => header('bad header')).toThrow();
    expect(() => pathParam('')).toThrow();
    expect(() => pathSegment(-1)).toThrow();
    expect(pathParam('tenantId').select({ method: 'GET', path: '/t/acme', headers: {}, query: {}, params: { tenantId: 'acme' }, state: {} })?.value).toBe('acme');
    expect(pathParam('tenantId').select({ method: 'GET', path: '/t/acme', headers: {}, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(pathSegment(1).select({ method: 'GET', path: '/t/acme/items', headers: {}, query: {}, params: {}, state: {} })?.value).toBe('acme');
    expect(pathSegment(5).select({ method: 'GET', path: '/t/acme', headers: {}, query: {}, params: {}, state: {} })).toBeUndefined();
    expect(header('x-tenant').select({ method: 'GET', path: '/', headers: {}, get: () => 'acme', query: {}, params: {}, state: {} })?.value).toBe('acme');
    expect(header('x-tenant').select({ method: 'GET', path: '/', headers: {}, query: {}, params: {}, state: {} })).toBeUndefined();
  });
});

describe('context auth binding and error helper edge contracts', () => {
  it('checks error helpers and duplicate-copy brand matching', () => {
    const err = resolverTimeoutError(500);
    expect(isTenantError(err)).toBe(true);
    expect(isTenantError(new NextRushError('x', { status: 400, code: 'X' }))).toBe(false);
    expect(isTenantError(Object.assign(new NextRushError('x', { status: 400, code: 'TENANT_X' }), { name: 'TenantError' }))).toBe(true);
    expect(staleAbandonedError().status).toBe(503);
    expect(overloadedError(10).status).toBe(503);
    expect(staleTenantError('t1', 2, undefined).status).toBe(503);
    expect(wrongRegionError(undefined).status).toBe(421);
    expect(wrongCellError(undefined).status).toBe(421);
    expect(abortedError(new Error('abort')).status).toBe(499);
    expect(admissionFailedError().status).toBe(500);
    expect(refConflictError().status).toBe(500);
    expect(immutableError().status).toBe(500);
  });

  it('handles unowned context slots, auth mismatch detection, and rebind hooks', () => {
    const tenant = createTestTenant({ tenantId: 't1', data: { ok: true } });
    const ctx = { state: {} as Record<PropertyKey, unknown> };
    expect(getTenant(ctx)).toBeUndefined();
    expect(() => requireTenant(ctx)).toThrow();

    ctx.state[TENANT_CONTEXT_KEY] = Object.freeze({ tenantId: 't1', path: [], data: {} });
    expect(getTenant(ctx)?.tenantId).toBe('t1');

    ctx.state[AUTH_CONTEXT_KEY] = 'invalid';
    expect(findAuthMismatch(ctx, tenant)).toBe('invalid_auth_context');

    ctx.state[AUTH_CONTEXT_KEY] = { status: 'authenticated', scope: 'bad' };
    expect(findAuthMismatch(ctx, tenant)).toBe('invalid_auth_scope');

    ctx.state[AUTH_CONTEXT_KEY] = { status: 'authenticated' };
    expect(findAuthMismatch(ctx, tenant)).toBe('unscoped_auth_on_ambient_tenant');
    expect(() => rebindAuthIfPresent(ctx, tenant)).toThrow();

    const rebound: string[] = [];
    ctx.state[AUTH_CONTEXT_KEY] = {
      status: 'authenticated',
      grants: [{ tenantId: 'other' }],
    };
    ctx.state[AUTH_REBIND_HOOK_KEY] = (next: { tenantId: string }) => {
      rebound.push(next.tenantId);
    };
    expect(findAuthMismatch(ctx, tenant)).toBe('tenant_mismatch');
    rebindAuthOnEnter(ctx, tenant);
    rebindAuthIfPresent(ctx, tenant);
    expect(rebound).toEqual(['t1', 't1']);
  });
});
