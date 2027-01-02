import { describe, expect, it } from 'vitest';
import {
  defineTenancy,
  header,
  okTenant,
  subdomain,
  customDomain,
  pathParam,
  pathSegment,
  customSource,
  type TenantStore,
} from '../index.js';
import { defineClassTenancy } from '../class.js';
import { createTenantVerifier, trustSigned } from '../propagation.js';

function createSecretCircularStore(namespace: string): TenantStore {
  const store: TenantStore & {
    readonly apiKey: string;
    readonly password: string;
    self?: unknown;
  } = {
    namespace,
    apiKey: 'sk_live_SUPER_SECRET_KEY_12345',
    password: 'db-password-DO-NOT-LEAK',
    get: async () => undefined,
    set: async () => {},
    invalidate: async () => {},
  };
  store.self = store;
  return store;
}

function assertDeepFrozen(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== 'object' || value === null) return;
  if (seen.has(value)) return;
  seen.add(value);
  expect(Object.isFrozen(value)).toBe(true);
  for (const key of Object.getOwnPropertyNames(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc !== undefined) {
      assertDeepFrozen(desc.value, seen);
    }
  }
}

const mockSchema = {
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (value: unknown) => ({ value: value as { readonly plan: string } }),
  },
};

describe('tenancy.describe()', () => {
  it('returns a pre-computed deeply frozen secret-free JSON snapshot', () => {
    const secretStore = createSecretCircularStore('erp:prod-v1');
    const skipPredicate = (req: { readonly path: string }) => req.path.startsWith('/public');
    const tenancy = defineTenancy('erp')
      .from(
        header('x-tenant-id'),
        subdomain({ rootDomain: 'app.example.com' }),
        customDomain({ ignoreDomains: ['app.example.com'] }),
        pathParam('tenantId'),
        pathSegment(0, { prefix: '/t' }),
        customSource('jwt-tid', () => undefined)
      )
      .scopes('org', 'branch')
      .schema(mockSchema)
      .regions('us-east', 'eu-west')
      .cells('cell-1', 'cell-2')
      .resolve(({ value }) => okTenant(value, { plan: 'pro' }))
      .resolveScope(({ tenant }) => tenant.path)
      .admit(() => true)
      .cache({ ttlMs: 30_000, negativeTtlMs: 5_000, maxEntries: 500, maxScopeEntries: 750 })
      .cacheStore(secretStore, { ttlMs: 60_000, maxRecordBytes: 32_768, onStoreError: 'fail-closed' })
      .limits({ timeoutMs: 2_500, maxInFlight: 250, coalesce: false })
      .denyMode('404')
      .skip('/health', '/webhooks/*', skipPredicate)
      .build();

    const first = tenancy.describe();
    const second = tenancy.describe();

    expect(first).toBe(second);
    assertDeepFrozen(first);

    expect(first.schema).toBe('nextrush.tenancy.v1');
    expect(first.name).toBe('erp');
    expect(first.selectors).toEqual([
      { name: 'header:x-tenant-id', kind: 'header' },
      { name: 'subdomain', kind: 'subdomain' },
      { name: 'custom-domain', kind: 'custom-domain' },
      { name: 'path:tenantId', kind: 'path-param' },
      { name: 'path:/t:0', kind: 'path-segment' },
      { name: 'jwt-tid', kind: 'custom' },
    ]);
    expect(first.scopes).toEqual(['org', 'branch']);
    expect(first.hasSchema).toBe(true);
    expect(first.regions).toEqual(['us-east', 'eu-west']);
    expect(first.cells).toEqual(['cell-1', 'cell-2']);
    expect(first.hasResolveScope).toBe(true);
    expect(first.hasAdmit).toBe(true);
    expect(first.denyMode).toBe('404');
    expect(first.skipPatterns).toEqual(['/health', '/webhooks/*']);
    expect(first.skipPredicateCount).toBe(1);
    expect(first.cache).toEqual({
      ttlMs: 30_000,
      negativeTtlMs: 5_000,
      maxEntries: 500,
      maxScopeEntries: 750,
    });
    expect(first.cacheStore).toEqual({
      namespace: 'erp:prod-v1',
      keyPrefix: 'erp%3Aprod-v1:',
      ttlMs: 60_000,
      maxRecordBytes: 32_768,
      onStoreError: 'fail-closed',
    });
    expect(first.limits).toEqual({
      timeoutMs: 2_500,
      maxInFlight: 250,
      coalesce: false,
    });
    expect(first.errorCodes).toContain('TENANT_NOT_FOUND');
    expect(first.errorCodes).toContain('TENANT_AUTH_MISMATCH');
    expect(first.errorCodes).toContain('TENANT_WRONG_REGION');

    const json1 = JSON.stringify(first);
    const json2 = JSON.stringify(second);
    expect(json1).toBe(json2);
    expect(json1).not.toContain('sk_live_SUPER_SECRET_KEY_12345');
    expect(json1).not.toContain('db-password-DO-NOT-LEAK');
    expect(json1).not.toContain('/public');
    expect(json1).not.toContain('=>');

    expect(() => {
      (first as { name: string }).name = 'mutated';
    }).toThrow(TypeError);
    expect(() => {
      (first.selectors as { name: string; kind: string }[]).push({ name: 'x', kind: 'custom' });
    }).toThrow(TypeError);
    expect(() => {
      if (first.cache !== false) {
        (first.cache as { ttlMs: number }).ttlMs = 1;
      }
    }).toThrow(TypeError);
  });

  it('reports false/absent defaults cleanly when optional features are omitted', () => {
    const tenancy = defineTenancy()
      .from(header())
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    const desc = tenancy.describe();
    expect(desc.schema).toBe('nextrush.tenancy.v1');
    expect(desc.name).toBe('tenancy');
    expect(desc.scopes).toEqual([]);
    expect(desc.hasSchema).toBe(false);
    expect(Object.hasOwn(desc, 'regions')).toBe(false);
    expect(Object.hasOwn(desc, 'cells')).toBe(false);
    expect(desc.hasResolveScope).toBe(false);
    expect(desc.hasAdmit).toBe(false);
    expect(desc.denyMode).toBe('403');
    expect(desc.skipPatterns).toEqual([]);
    expect(desc.skipPredicateCount).toBe(0);
    expect(desc.cache).toBe(false);
    expect(desc.cacheStore).toBe(false);
    expect(desc.limits).toEqual({
      timeoutMs: 5_000,
      maxInFlight: 1_000,
      coalesce: true,
    });
  });

  it('labels trustSigned selectors with kind "signed" without leaking keys', () => {
    const verifier = createTenantVerifier({
      keys: { k1: 'a'.repeat(32) },
      allowedIssuers: ['edge'],
      audience: 'api',
    });
    const tenancy = defineTenancy('signed-app')
      .from(trustSigned(verifier, { name: 'edge-token' }))
      .resolve(({ value }) => okTenant(value, {}))
      .build();

    const desc = tenancy.describe();
    expect(desc.selectors).toEqual([{ name: 'edge-token', kind: 'signed' }]);
    expect(JSON.stringify(desc)).not.toContain('a'.repeat(32));
  });

  it('forwards describe() identically on ClassTenancyHandle', () => {
    const handle = defineClassTenancy('class-erp')
      .from(header('x-tenant-id'))
      .scopes('org')
      .regions('ap-southeast-1')
      .denyMode('404')
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    const first = handle.describe();
    const second = handle.describe();
    expect(first).toBe(second);
    assertDeepFrozen(first);
    expect(first.schema).toBe('nextrush.tenancy.v1');
    expect(first.name).toBe('class-erp');
    expect(first.selectors).toEqual([{ name: 'header:x-tenant-id', kind: 'header' }]);
    expect(first.scopes).toEqual(['org']);
    expect(first.regions).toEqual(['ap-southeast-1']);
    expect(first.denyMode).toBe('404');
  });

  it('throws TENANT_CONFIG_INVALID if an inject-backed ClassTenancyHandle calls describe() before DI boot', () => {
    const depToken = Symbol('dep');
    const handle = defineClassTenancy('injected-erp')
      .from(header('x-tenant-id'))
      .inject(depToken)
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    expect(() => handle.describe()).toThrow(/must be resolved through injected-erp\.module\(\)/);
  });
});
