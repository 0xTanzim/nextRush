import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  customDomain,
  customSource,
  defineTenancy,
  header,
  okTenant,
  pathSegment,
  subdomain,
  tenantKey,
} from '../index.js';
import type { TenantRequest } from '../types.js';
import { failure, fakeReq } from './_helpers.js';

function resolveData(data: unknown) {
  const tenancy = defineTenancy('json-test')
    .from(header('x-tenant-id'))
    .resolve(() => okTenant('acme', data))
    .build();
  return tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
}

describe('strict JSON validation and selector hardening', () => {
  it('accepts arbitrary pure JSON values and deeply freezes every object and array', async () => {
    await fc.assert(
      fc.property(fc.jsonValue(), async (value) => {
        const tenant = await resolveData({ payload: value });
        expect(Object.isFrozen(tenant)).toBe(true);
        expect(Object.isFrozen(tenant.data)).toBe(true);
        expect(tenant.data).toEqual({ payload: value });
        expect(() => {
          (tenant.data as Record<string, unknown>).injected = true;
        }).toThrow();
      }),
      { numRuns: 50, seed: 42 }
    );
  });

  it('rejects non-JSON values, accessors, sparse arrays, non-finite numbers, and cycles', async () => {
    const withGetter = Object.defineProperty({}, 'plan', {
      enumerable: true,
      get() {
        return 'pro';
      },
    });
    const sparse = new Array<string>(2);
    sparse[0] = 'a';
    const cycle: Record<string, unknown> = { ok: true };
    cycle.self = cycle;

    const arrWithExtra = ['a'] as unknown as string[] & { extra: Date };
    arrWithExtra.extra = new Date();
    const arrWithSym = ['a'] as unknown as Record<symbol, unknown>;
    arrWithSym[Symbol('s')] = 1;

    const badValues: readonly unknown[] = [
      { d: new Date('2026-01-01T00:00:00Z') },
      { m: new Map([['a', 1]]) },
      { s: new Set(['x']) },
      { b: BigInt(42) },
      { r: /abc/ },
      { u: new Uint8Array([1, 2]) },
      { n: Number.NaN },
      { i: Number.POSITIVE_INFINITY },
      { ni: Number.NEGATIVE_INFINITY },
      { fn: () => 1 },
      { sym: Symbol('s') },
      { und: undefined },
      withGetter,
      { sparse },
      { arrWithExtra },
      { arrWithSym },
      cycle,
    ];

    for (const bad of badValues) {
      const err = await failure(() => resolveData(bad));
      expect(err).toMatchObject({ status: 500, code: 'TENANT_INVALID_RECORD' });
    }
  });

  it('strips forbidden prototype keys without polluting Object.prototype', async () => {
    const payload = JSON.parse('{"__proto__":{"polluted":true},"constructor":"bad","plan":"pro"}');
    const tenant = await resolveData(payload);
    expect(tenant.data).toEqual({ plan: 'pro' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(tenant.data, '__proto__')).toBe(false);
    expect(Object.hasOwn(tenant.data, 'constructor')).toBe(false);
  });

  it('enforces ASCII-only host parsing (rejects Kelvin sign) and non-canonical IP literals', () => {
    const sub = subdomain({ rootDomain: 'example.com' });
    const dom = customDomain();

    expect(() => sub.select(fakeReq({ headers: { host: 'ac\u212a.example.com' } }))).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );
    expect(sub.select(fakeReq({ headers: { host: '127.0.0.1' } }))).toBeUndefined();
    expect(sub.select(fakeReq({ headers: { host: '[::1]:8080' } }))).toBeUndefined();
    expect(() => dom.select(fakeReq({ headers: { host: '0177.0.0.1' } }))).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );
    expect(() => dom.select(fakeReq({ headers: { host: '127.1' } }))).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );
  });

  it('rejects mixed-case multi-value headers and works when req.get is absent', () => {
    const hdr = header('X-Tenant-Id');
    const mixedMulti = {
      method: 'GET',
      path: '/',
      params: {},
      query: {},
      headers: { 'X-Tenant-Id': ['acme', 'evil'] },
      state: {},
    } as unknown as TenantRequest;
    expect(() => hdr.select(mixedMulti)).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );

    const conflicting = {
      method: 'GET',
      path: '/',
      params: {},
      query: {},
      headers: { 'X-Tenant-Id': 'acme', 'x-tenant-id': 'evil' },
      state: {},
    } as unknown as TenantRequest;
    expect(() => hdr.select(conflicting)).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );

    const noGet = {
      method: 'GET',
      path: '/',
      params: {},
      query: {},
      headers: { 'X-Tenant-Id': 'acme' },
      state: {},
    } as unknown as TenantRequest;
    expect(hdr.select(noGet)).toEqual({ source: 'header:x-tenant-id', value: 'acme' });
  });

  it('rejects path traversal in pathSegment and supports customSource string shorthand', () => {
    const seg = pathSegment(0, { prefix: '/t' });
    expect(seg.select(fakeReq({ path: '/t/acme/orders' }))).toEqual({
      source: 'path:/t:0',
      value: 'acme',
    });
    expect(() => seg.select(fakeReq({ path: '/t/%2e%2e/orders' }))).toThrow(
      expect.objectContaining({ status: 400, code: 'TENANT_INVALID_IDENTIFIER' })
    );

    const custom = customSource('api-key', (req) => req.headers['x-key'] as string | undefined);
    expect(custom.select(fakeReq({ headers: { 'x-key': 'k1' } }))).toEqual({
      source: 'api-key',
      value: 'k1',
    });
  });

  it('keeps scoped tenantKey injective across tenantId, scope paths, namespace, and key', () => {
    const k1 = tenantKey(
      { tenantId: 'a', path: [{ kind: 'b', id: 'c' }] },
      'ns',
      'k'
    );
    const k2 = tenantKey(
      { tenantId: 'a:b', path: [{ kind: 'c', id: 'ns' }] },
      'k',
      'x'
    );
    const k3 = tenantKey('a', 'ns', 'k');
    const k4 = tenantKey({ tenantId: 'a', path: [] }, 'ns', 'k');
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k3).toBe(k4);

    void fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9-]{1,12}$/),
        fc.stringMatching(/^[a-z0-9-]{1,12}$/),
        fc.stringMatching(/^[a-z0-9-]{1,12}$/),
        fc.stringMatching(/^[a-z0-9-]{1,12}$/),
        (t1, t2, id1, id2) => {
          const left = tenantKey({ tenantId: t1, path: [{ kind: 'branch', id: id1 }] }, 'orders', 'latest');
          const right = tenantKey({ tenantId: t2, path: [{ kind: 'branch', id: id2 }] }, 'orders', 'latest');
          expect(left === right).toBe(t1 === t2 && id1 === id2);
        }
      ),
      { numRuns: 50, seed: 7 }
    );
  });
});
