import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import * as api from '../index.js';
import {
  checkTenantAuthScopeBinding,
  readAmbientTenantBinding,
  TENANT_CONTEXT_KEY,
  type AmbientTenantBinding,
  type ScopeBindingMismatch,
} from '../index.js';

describe('@nextrush/stage-meta public surface', () => {
  it('locks the root export list', () => {
    expect(Object.keys(api).sort()).toEqual([
      'ALLOW_CROSS_TENANT_AMBIENT_KEY',
      'AUTH_CONTEXT_KEY',
      'AUTH_PARAM_REQUIRED_KEY',
      'AUTH_REBIND_HOOK_KEY',
      'CLASS_CONTAINER_KEY',
      'CLASS_INSPECTION_KEY',
      'CLASS_OBSERVED_KEY',
      'CLASS_PARAM_DECORATOR_FACTORY_KEY',
      'CLASS_REBIND_KEY',
      'CURRENT_IR_SCHEMA_VERSION',
      'DISPATCH_SETTLED_SYNC',
      'DI_TOKEN',
      'DOCTOR_PROVIDER',
      'DYNAMIC_OVERFLOW_ROUTE_ID',
      'EFFECTS_FORBIDDEN_AFTER_HANDLER',
      'EXECUTION_TIERS',
      'GUARD_DENY_STATUS_KEY',
      'GUARD_SKIP_ON_OPTIONAL_KEY',
      'GUARD_SKIP_ON_PUBLIC_KEY',
      'INGRESS_TIME_KEY',
      'INSPECT_PROVIDER',
      'IR_COMPILER_VERSION',
      'JSON_FAST_STAGE_KEY',
      'LoweringFlags',
      'MAX_SCOPE_DEPTH',
      'MAX_TENANT_ID_LENGTH',
      'MIDDLEWARE_META',
      'MIDDLEWARE_NAME_KEY',
      'OBSERVE_ASYNC_FACTORY_KEY',
      'OBSERVE_ATTACH_CAPABILITIES_KEY',
      'OBSERVE_HANDLE_KEY',
      'OBSERVE_MODULE_HANDLE_KEY',
      'OBSERVE_RUN_SYNC_SPAN_KEY',
      'OBSERVE_SAMPLED_CHECK_KEY',
      'OBSERVE_TRACER_CLASS_KEY',
      'OBSERVE_TRACE_SERVICES_KEY',
      'RAW_ABORTED_KEY',
      'RAW_CLOSE_TARGET_KEY',
      'RAW_SIGNAL_KEY',
      'RESOLVED_PROMISE',
      'ROUTER_SEAL_CONTROL_KEY',
      'ROUTES_OWNERS_KEY',
      'ROUTES_OWNER_KEY',
      'ROUTE_AUTH_POLICIES',
      'ROUTE_CAPS_ALL_MASK',
      'ROUTE_METADATA',
      'ROUTE_PATH_RESTORE_KEY',
      'ROUTE_PREFIX_KEY',
      'RouteCaps',
      'SECURITY_AUDIT',
      'SECURITY_AUDITS_KEY',
      'SECURITY_CAPABILITIES',
      'SECURITY_CORE_EFFECTS_MASK',
      'SECURITY_OBSERVED_EFFECTS_MASK',
      'SECURITY_PARITY_EFFECTS_MASK',
      'SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK',
      'SKIP_ON_BODYLESS',
      'STAGE_DESCRIPTOR_SCHEMA',
      'STAGE_DESCRIPTOR_VERSION_KEY',
      'STAGE_EFFECTS',
      'STAGE_EFFECTS_ALL_MASK',
      'STAGE_KIND',
      'STAGE_SECURITY_CAPABILITIES',
      'STREAM_OBSERVER_KEY',
      'STREAM_SINK_KEY',
      'StageEffects',
      'StageKind',
      'TELEMETRY_CARRIER_KEY',
      'TENANCY_ROUTE_MODE_KEY',
      'TENANCY_STAGE_KEY',
      'TENANT_CONTEXT_KEY',
      'TIMED_OUT_KEY',
      'TRY_SKIP_UNCOMPRESSED',
      'UNMATCHED_ROUTE_ID',
      'WEBHOOK_CONTEXT_KEY',
      'WRAPPED_STAGE_ORIGINS_KEY',
      'bindingCoversPath',
      'checkTenantAuthScopeBinding',
      'classifySecurityCapabilities',
      'classifyStageEffects',
      'classifyStageKind',
      'defineMiddleware',
      'forwardStageMeta',
      'isAuthPolicyPreserved',
      'isRouteAuthPolicy',
      'isSecurityCapability',
      'isTenancyStage',
      'isValidExecutionTier',
      'isValidRouteCapsMask',
      'isValidStageEffectsMask',
      'isValidStageKind',
      'markSkipOnBodyless',
      'readAmbientTenantBinding',
      'readCanonicalAuthPolicy',
      'readClassLoweredPreStages',
      'readStageDescriptor',
      'recordWrappedStageOrigins',
      'registerClassLoweredPreStages',
      'stageWrapsOrigin',
      'stampMiddlewareMeta',
      'tagSecurityCapabilities',
      'tagStage',
      'tagStageEffects',
      'toStageIR',
    ]);
  });
});

describe('ambient tenant and auth scope binding', () => {
  const org = { kind: 'org', id: 'o1' };
  const team = { kind: 'team', id: 't1' };
  const slot = (value: unknown): Record<string | symbol, unknown> => ({ [TENANT_CONTEXT_KEY]: value });

  it('reads an own tenant slot and defaults a missing path to []', () => {
    const binding: AmbientTenantBinding | undefined = readAmbientTenantBinding(
      slot({ tenantId: 'a', path: [org], data: {}, source: 'header' })
    );
    expect(binding).toEqual({ tenantId: 'a', path: [org] });
    expect(readAmbientTenantBinding(slot({ tenantId: 'a' }))).toEqual({ tenantId: 'a', path: [] });
  });

  it('ignores absent, inherited, and invalid tenant slots', () => {
    expect(readAmbientTenantBinding({})).toBeUndefined();
    const inherited = Object.create(slot({ tenantId: 'a' })) as Record<string | symbol, unknown>;
    expect(readAmbientTenantBinding(inherited)).toBeUndefined();
    for (const tenantId of ['', '   ', '__proto__', 'constructor', 'prototype', 42, undefined]) {
      expect(readAmbientTenantBinding(slot({ tenantId }))).toBeUndefined();
    }
    for (const value of [null, undefined, 'a', { id: 'a' }]) {
      expect(readAmbientTenantBinding(slot(value))).toBeUndefined();
    }
    for (const path of ['org', [null], [{ kind: 'org' }], [{ kind: '', id: 'o1' }]]) {
      expect(readAmbientTenantBinding(slot({ tenantId: 'a', path }))).toBeUndefined();
    }
  });

  it('reports no mismatch when either side is unbound', () => {
    const ambient = { tenantId: 'a', path: [] };
    expect(checkTenantAuthScopeBinding(undefined, { tenantId: 'b' })).toBeNull();
    expect(checkTenantAuthScopeBinding(ambient, undefined)).toBeNull();
  });

  it('reports invalid_scope for malformed auth scopes', () => {
    const ambient = { tenantId: 'a', path: [] };
    const malformed: readonly unknown[] = [
      {},
      null,
      'a',
      { tenantId: 1 },
      { tenantId: '' },
      { tenantId: ' a' },
      Object.create({ tenantId: 'a' }),
      { tenantId: 'a', path: 'org' },
      { tenantId: 'a', path: null },
      { tenantId: 'a', path: [null] },
      { tenantId: 'a', path: [{ kind: 'org' }] },
      { tenantId: 'a', path: Array.from({ length: 17 }, () => org) },
      Object.assign(Object.create({ path: [org] }) as object, { tenantId: 'a' }),
    ];
    for (const scope of malformed) {
      expect(
        checkTenantAuthScopeBinding(ambient, scope as { readonly tenantId?: unknown })
      ).toMatchObject({ reason: 'invalid_scope', ambientTenantId: 'a' });
    }
  });

  it('rejects inherited fields and unsafe identifiers in the tenant slot', () => {
    const inherit = (proto: object, own: object = {}): unknown =>
      Object.assign(Object.create(proto) as object, own);
    const unsafe = ['a\u0000b', 'a\u001fb', 'a\u007fb', 'a\u0080b', 'a\u009fb', 'a\ud800b', 'a\udc00', ' a', 'a ', 'a'.repeat(129)];
    for (const id of unsafe) {
      expect(readAmbientTenantBinding(slot({ tenantId: id }))).toBeUndefined();
      expect(readAmbientTenantBinding(slot({ tenantId: 'a', path: [{ kind: id, id: 'o1' }] }))).toBeUndefined();
      expect(readAmbientTenantBinding(slot({ tenantId: 'a', path: [{ kind: 'org', id }] }))).toBeUndefined();
    }
    for (const value of [
      inherit({ tenantId: 'a' }),
      inherit({ path: [org] }, { tenantId: 'a' }),
      { tenantId: 'a', path: [inherit(org)] },
      { tenantId: 'a', path: [inherit({ id: 'o1' }, { kind: 'org' })] },
      { tenantId: 'a', path: Array.from({ length: 17 }, () => org) },
    ]) {
      expect(readAmbientTenantBinding(slot(value))).toBeUndefined();
    }
    const longest = 'a'.repeat(128);
    const deepest = Array.from({ length: 16 }, () => org);
    expect(readAmbientTenantBinding(slot({ tenantId: longest, path: deepest }))).toEqual({
      tenantId: longest,
      path: deepest,
    });
    expect(readAmbientTenantBinding(slot({ tenantId: 'a\u{1F600}' }))?.tenantId).toBe('a\u{1F600}');
  });

  it('property: any control character invalidates a tenant identifier', () => {
    const control = fc.oneof(fc.integer({ min: 0, max: 0x1f }), fc.integer({ min: 0x7f, max: 0x9f }));
    void fc.assert(
      fc.property(control, (code) => {
        const tenantId = `a${String.fromCharCode(code)}b`;
        expect(readAmbientTenantBinding(slot({ tenantId }))).toBeUndefined();
      }),
      { seed: 20261231, numRuns: 64 }
    );
  });

  it('rejects removed legacy scope fields as invalid_scope', () => {
    for (const field of ['orgId', 'branchId', 'workspaceId'] as const) {
      expect(
        checkTenantAuthScopeBinding(
          { tenantId: 'a', path: [org] },
          { tenantId: 'a', path: [org], [field]: 'o1' } as { readonly tenantId?: unknown }
        )
      ).toMatchObject({ reason: 'invalid_scope' });
    }
  });

  it('reports tenant and path mismatches', () => {
    const ambient = { tenantId: 'a', path: [org, team] };
    const tenantMismatch: ScopeBindingMismatch | null = checkTenantAuthScopeBinding(ambient, {
      tenantId: 'b',
    });
    expect(tenantMismatch).toEqual({ reason: 'tenant_mismatch', ambientTenantId: 'a', authTenantId: 'b' });
    const pathMismatch = { reason: 'path_mismatch', ambientTenantId: 'a', authTenantId: 'a' };
    for (const path of [[{ kind: 'org', id: 'o2' }], [{ kind: 'team', id: 'o1' }]]) {
      expect(checkTenantAuthScopeBinding(ambient, { tenantId: 'a', path })).toEqual(pathMismatch);
    }
  });

  it('enforces one-way ancestor-to-descendant binding only', () => {
    const deep = { tenantId: 'a', path: [org, team] };
    const shallow = { tenantId: 'a', path: [org] };
    expect(checkTenantAuthScopeBinding(deep, shallow)).toBeNull();
    expect(checkTenantAuthScopeBinding(shallow, deep)).toMatchObject({ reason: 'path_mismatch' });
    expect(checkTenantAuthScopeBinding(deep, { tenantId: 'a' })).toBeNull();
    expect(checkTenantAuthScopeBinding(deep, { tenantId: 'a', path: [] })).toBeNull();
    expect(checkTenantAuthScopeBinding({ tenantId: 'a', path: [] }, deep)).toMatchObject({
      reason: 'path_mismatch',
    });
  });

  it('property: auth scope binds only when auth path is an ancestor prefix of ambient path', () => {
    const pathArb = fc.array(
      fc.record({ kind: fc.constantFrom('k', 'm'), id: fc.constantFrom('1', '2') }),
      { maxLength: 4 }
    );
    const encode = (path: readonly { kind: string; id: string }[]): string =>
      `/${path.map((n) => `${n.kind}:${n.id}/`).join('')}`;
    void fc.assert(
      fc.property(pathArb, pathArb, (ambientPath, authPath) => {
        const result = checkTenantAuthScopeBinding(
          { tenantId: 't', path: ambientPath },
          { tenantId: 't', path: authPath }
        );
        expect(result === null).toBe(encode(ambientPath).startsWith(encode(authPath)));
      }),
      { seed: 20261231, numRuns: 100 }
    );
  });
});
