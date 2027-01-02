import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import * as stageMeta from '../index.js';
import {
  ALLOW_CROSS_TENANT_AMBIENT_KEY,
  AUTH_REBIND_HOOK_KEY,
  bindingCoversPath,
  checkTenantAuthScopeBinding,
  forwardStageMeta,
  isTenancyStage,
  MAX_SCOPE_DEPTH,
  MAX_TENANT_ID_LENGTH,
  readAmbientTenantBinding,
  recordWrappedStageOrigins,
  TENANCY_STAGE_KEY,
  TENANT_CONTEXT_KEY,
} from '../index.js';
import type { Middleware } from '@nextrush/types';

describe('stage-meta tenancy binding and shared symbols', () => {
  const companyA = { kind: 'company', id: 'comp-a' } as const;
  const companyB = { kind: 'company', id: 'comp-b' } as const;
  const london = { kind: 'branch', id: 'london' } as const;
  const berlin = { kind: 'branch', id: 'berlin' } as const;

  it('exports canonical tenancy bounds and cross-package symbols', () => {
    expect(MAX_TENANT_ID_LENGTH).toBe(128);
    expect(MAX_SCOPE_DEPTH).toBe(16);
    expect(typeof TENANCY_STAGE_KEY).toBe('symbol');
    expect(typeof AUTH_REBIND_HOOK_KEY).toBe('symbol');
    expect(typeof ALLOW_CROSS_TENANT_AMBIENT_KEY).toBe('symbol');
    expect('isLegacyCompatible' in stageMeta).toBe(false);
    expect('isPrefixCompatible' in stageMeta).toBe(false);
  });

  it('enforces strictly one-way ancestor containment in bindingCoversPath', () => {
    const companyGrant = { tenantId: 'acme', path: [companyA], inherit: true };
    expect(bindingCoversPath(companyGrant, 'acme', [companyA])).toBe(true);
    expect(bindingCoversPath(companyGrant, 'acme', [companyA, berlin])).toBe(true);
    expect(bindingCoversPath(companyGrant, 'acme', [companyB])).toBe(false);
    expect(bindingCoversPath(companyGrant, 'acme', [])).toBe(false);
    expect(bindingCoversPath(companyGrant, 'other', [companyA])).toBe(false);

    const exactGrant = { tenantId: 'acme', path: [companyB, london], inherit: false };
    expect(bindingCoversPath(exactGrant, 'acme', [companyB, london])).toBe(true);
    expect(
      bindingCoversPath(exactGrant, 'acme', [companyB, london, { kind: 'team', id: 't1' }])
    ).toBe(false);
    expect(bindingCoversPath(exactGrant, 'acme', [companyB])).toBe(false);
    expect(bindingCoversPath(exactGrant, 'acme', [])).toBe(false);

    const rootGrant = { tenantId: 'acme', path: [] };
    expect(bindingCoversPath(rootGrant, 'acme', [])).toBe(true);
    expect(bindingCoversPath(rootGrant, 'acme', [companyA, berlin])).toBe(true);
    expect(bindingCoversPath(rootGrant, 'other', [])).toBe(false);
  });

  it('rejects missing, inherited, legacy, malformed, and oversized scope fields', () => {
    expect(bindingCoversPath({ tenantId: 'acme' } as { tenantId: string; path: readonly [] }, 'acme', [])).toBe(false);
    expect(
      bindingCoversPath(
        Object.assign(Object.create({ tenantId: 'acme' }) as object, { path: [companyA] }) as unknown as {
          tenantId: string;
          path: readonly (typeof companyA)[];
        },
        'acme',
        [companyA]
      )
    ).toBe(false);
    expect(
      bindingCoversPath(
        Object.assign(Object.create({ path: [] }) as object, { tenantId: 'acme' }) as unknown as {
          tenantId: string;
          path: readonly [];
        },
        'acme',
        []
      )
    ).toBe(false);
    expect(
      bindingCoversPath({ tenantId: 'acme', path: [{ kind: 'constructor', id: 'x' }] }, 'acme', [
        { kind: 'constructor', id: 'x' },
      ])
    ).toBe(false);
    expect(
      bindingCoversPath({ tenantId: 'a'.repeat(129), path: [] }, 'a'.repeat(129), [])
    ).toBe(false);
    expect(
      bindingCoversPath(
        { tenantId: 'acme', path: Array.from({ length: 17 }, () => companyA) },
        'acme',
        Array.from({ length: 17 }, () => companyA)
      )
    ).toBe(false);
  });

  it('rejects narrow-to-broad binding and removed legacy scope fields in checkTenantAuthScopeBinding', () => {
    const branchScope = { tenantId: 'acme', path: [companyB, london] };
    expect(checkTenantAuthScopeBinding({ tenantId: 'acme', path: [] }, branchScope)).toMatchObject({
      reason: 'path_mismatch',
    });
    expect(checkTenantAuthScopeBinding({ tenantId: 'acme', path: [companyB] }, branchScope)).toMatchObject({
      reason: 'path_mismatch',
    });
    expect(checkTenantAuthScopeBinding({ tenantId: 'acme', path: [companyB, london] }, branchScope)).toBeNull();
    expect(
      checkTenantAuthScopeBinding({ tenantId: 'acme', path: [companyB, london] }, { tenantId: 'acme', path: [companyB] })
    ).toBeNull();

    for (const field of ['orgId', 'branchId', 'workspaceId'] as const) {
      expect(
        checkTenantAuthScopeBinding(
          { tenantId: 'acme', path: [] },
          { tenantId: 'acme', path: [], [field]: 'legacy-1' } as { readonly tenantId: string }
        )
      ).toMatchObject({ reason: 'invalid_scope' });
    }
  });

  it('reads ambient tenant slot without trusting legacy fields or inherited properties', () => {
    const state = { [TENANT_CONTEXT_KEY]: { tenantId: 'acme', path: [companyA] } };
    expect(readAmbientTenantBinding(state)).toEqual({ tenantId: 'acme', path: [companyA] });
    expect(readAmbientTenantBinding(Object.create(state) as Record<string | symbol, unknown>)).toBeUndefined();
  });

  it('forwards TENANCY_STAGE_KEY through forwardStageMeta and recognizes wrapped stages via isTenancyStage', () => {
    const base: Middleware = (_ctx, next) => next();
    Object.defineProperty(base, TENANCY_STAGE_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
    const once = forwardStageMeta(base, (_ctx, next) => next());
    const twice = forwardStageMeta(once, (_ctx, next) => next());
    const originOnly = recordWrappedStageOrigins((_ctx, next) => next(), [base]);
    const plain: Middleware = (_ctx, next) => next();

    expect((once as unknown as Record<symbol, unknown>)[TENANCY_STAGE_KEY]).toBe(true);
    expect((twice as unknown as Record<symbol, unknown>)[TENANCY_STAGE_KEY]).toBe(true);
    expect(isTenancyStage(base)).toBe(true);
    expect(isTenancyStage(once)).toBe(true);
    expect(isTenancyStage(twice)).toBe(true);
    expect(isTenancyStage(originOnly)).toBe(true);
    expect(isTenancyStage(plain)).toBe(false);
    expect(isTenancyStage(null)).toBe(false);
    expect(isTenancyStage('tenancy')).toBe(false);
  });

  it('surfaces validated own-property region and cell on readAmbientTenantBinding while omitting absent or unsafe values', () => {
    const valid = readAmbientTenantBinding({
      [TENANT_CONTEXT_KEY]: { tenantId: 'acme', path: [], region: 'eu-west', cell: 'cell-2' },
    });
    expect(valid).toEqual({ tenantId: 'acme', path: [], region: 'eu-west', cell: 'cell-2' });
    expect(Object.isFrozen(valid)).toBe(true);

    const absent = readAmbientTenantBinding({ [TENANT_CONTEXT_KEY]: { tenantId: 'acme' } });
    expect(absent).toEqual({ tenantId: 'acme', path: [] });
    expect(absent !== undefined && Object.hasOwn(absent, 'region')).toBe(false);
    expect(absent !== undefined && Object.hasOwn(absent, 'cell')).toBe(false);

    const inherited = Object.assign(Object.create({ region: 'proto-eu', cell: 'proto-c1' }) as object, {
      tenantId: 'acme',
      path: [],
    });
    const fromInherited = readAmbientTenantBinding({ [TENANT_CONTEXT_KEY]: inherited });
    expect(fromInherited).toEqual({ tenantId: 'acme', path: [] });
    expect(fromInherited !== undefined && Object.hasOwn(fromInherited, 'region')).toBe(false);
    expect(fromInherited !== undefined && Object.hasOwn(fromInherited, 'cell')).toBe(false);

    const badValues = ['c1\r\nx', 'r'.repeat(129), ' eu', '__proto__', 123, null];
    for (const bad of badValues) {
      const result = readAmbientTenantBinding({
        [TENANT_CONTEXT_KEY]: { tenantId: 'acme', path: [], region: bad, cell: bad },
      });
      expect(result).toEqual({ tenantId: 'acme', path: [] });
    }
  });

  it('property: region and cell are surfaced if and only if they are valid own-property identifiers', async () => {
    const valArb = fc.oneof(
      fc.constantFrom('eu-west', 'us-east-1', 'cell-2', 'a'.repeat(128)),
      fc.constantFrom('', ' bad', 'a\nb', 'a\r\nb', 'a'.repeat(129), '__proto__', 'constructor')
    );
    const isValid = (v: string): boolean => {
      if (
        v.length === 0 ||
        v.length > 128 ||
        v.trim() !== v ||
        v === '__proto__' ||
        v === 'constructor' ||
        v === 'prototype'
      ) {
        return false;
      }
      for (let i = 0; i < v.length; i++) {
        const c = v.charCodeAt(i);
        if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return false;
      }
      return true;
    };
    await fc.assert(
      fc.property(valArb, valArb, (region, cell) => {
        const res = readAmbientTenantBinding({
          [TENANT_CONTEXT_KEY]: { tenantId: 'acme', path: [], region, cell },
        });
        expect(res?.tenantId).toBe('acme');
        expect(res?.region).toBe(isValid(region) ? region : undefined);
        expect(res?.cell).toBe(isValid(cell) ? cell : undefined);
      }),
      { seed: 20270102, numRuns: 100 }
    );
  });

  it('property: one-way containment matches prefix relation strictly', () => {
    const pathArb = fc.array(
      fc.record({ kind: fc.constantFrom('company', 'branch'), id: fc.constantFrom('a', 'b') }),
      { maxLength: 4 }
    );
    const encode = (path: readonly { kind: string; id: string }[]): string =>
      path.map((n) => `${n.kind}:${n.id}`).join('/');
    void fc.assert(
      fc.property(pathArb, pathArb, fc.boolean(), (grantPath, targetPath, inherit) => {
        const covered = bindingCoversPath({ tenantId: 't', path: grantPath, inherit }, 't', targetPath);
        const expected = inherit
          ? grantPath.length <= targetPath.length &&
            encode(targetPath).startsWith(encode(grantPath)) &&
            (grantPath.length === 0 || targetPath.length === grantPath.length || encode(targetPath)[encode(grantPath).length] === '/')
          : encode(grantPath) === encode(targetPath);
        expect(covered).toBe(expected);
      }),
      { seed: 20261231, numRuns: 150 }
    );
  });
});
