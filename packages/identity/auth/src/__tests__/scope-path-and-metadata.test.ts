import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  getAuth,
  getScopeId,
  normalizeScope,
  okAuth,
  setAuth,
  type AuthenticatedAuth,
  type TenantScope,
} from '../index.js';

interface SchoolScopeMeta extends Record<string, unknown> {
  readonly scopeType: 'organization' | 'branch';
  readonly allowedBranchIds: readonly string[];
}

describe('getScopeId and generic TenantScope<TMeta>', () => {
  it('reads matching node ids from TenantScope.path and returns undefined when absent', () => {
    const scope: TenantScope = {
      tenantId: 'school-1',
      path: [
        { kind: 'org', id: 'org-42' },
        { kind: 'branch', id: 'branch-7' },
      ],
    };

    expect(getScopeId(scope, 'org')).toBe('org-42');
    expect(getScopeId(scope, 'branch')).toBe('branch-7');
    expect(getScopeId(scope, 'workspace')).toBeUndefined();
    expect(getScopeId({ tenantId: 'school-1' }, 'org')).toBeUndefined();
    expect(getScopeId(undefined, 'org')).toBeUndefined();
  });

  it('rejects empty, whitespace, prototype-pollution kinds, and inherited path node properties', () => {
    const scope: TenantScope = {
      tenantId: 'school-1',
      path: [{ kind: 'org', id: 'org-1' }],
    };

    expect(getScopeId(scope, '')).toBeUndefined();
    expect(getScopeId(scope, '   ')).toBeUndefined();
    expect(getScopeId(scope, '__proto__')).toBeUndefined();
    expect(getScopeId(scope, 'constructor')).toBeUndefined();
    expect(getScopeId(scope, 'prototype')).toBeUndefined();

    const inheritedNode = Object.create({ kind: 'org', id: 'spoofed' }) as {
      kind: string;
      id: string;
    };
    expect(getScopeId({ path: [inheritedNode] }, 'org')).toBeUndefined();
  });

  it('preserves typed metadata through TenantScope<TMeta> and normalizeScope', () => {
    const raw: TenantScope<SchoolScopeMeta> = {
      tenantId: 'school-1',
      path: [
        { kind: 'org', id: 'org-1' },
        { kind: 'branch', id: 'branch-2' },
      ],
      metadata: {
        scopeType: 'branch',
        allowedBranchIds: ['branch-2', 'branch-3'],
      },
    };

    const normalized = normalizeScope(raw);
    expect(normalized.tenantId).toBe('school-1');
    expect(getScopeId(normalized, 'org')).toBe('org-1');
    expect(getScopeId(normalized, 'branch')).toBe('branch-2');
    expect(normalized.metadata?.scopeType).toBe('branch');
    expect(normalized.metadata?.allowedBranchIds).toEqual(['branch-2', 'branch-3']);
    expect(Object.isFrozen(normalized)).toBe(true);
    expect(Object.isFrozen(normalized.metadata)).toBe(true);

    const ctx = { state: {} as Record<string | symbol, unknown> };
    const resolved = okAuth<'admin', 'users:read'>({
      id: 'u-1',
      roles: ['admin'],
      permissions: ['users:read'],
      scope: normalized,
    });
    setAuth(ctx, resolved.auth);
    const typedAuth = getAuth<'admin', 'users:read', SchoolScopeMeta>(ctx) as AuthenticatedAuth<
      'admin',
      'users:read',
      SchoolScopeMeta
    >;
    expect(typedAuth.scope?.metadata?.scopeType).toBe('branch');
    expect(typedAuth.scope?.metadata?.allowedBranchIds).toEqual(['branch-2', 'branch-3']);
  });

  it('property: finds every distinct own-property node kind in path and returns undefined for absent kinds', async () => {
    const safeIdent = fc
      .stringMatching(/^[a-zA-Z0-9_-]{1,20}$/)
      .filter((s) => s !== '__proto__' && s !== 'constructor' && s !== 'prototype');

    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(safeIdent, safeIdent), {
          minLength: 0,
          maxLength: 8,
          selector: ([kind]) => kind,
        }),
        safeIdent,
        (entries, probeKind) => {
          const path = entries.map(([kind, id]) => ({ kind, id }));
          const scope: TenantScope = { tenantId: 't-1', path };

          for (const [kind, id] of entries) {
            expect(getScopeId(scope, kind)).toBe(id);
          }

          const expected = entries.find(([k]) => k === probeKind)?.[1];
          expect(getScopeId(scope, probeKind)).toBe(expected);
        },
      ),
      { seed: 20270102, numRuns: 100 },
    );
  });
});
