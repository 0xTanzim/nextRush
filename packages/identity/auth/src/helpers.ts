import type { Context, TenantScopePath } from '@nextrush/types';
import {
  grantCoversScopePath,
  hasUnsupportedScopeField,
  isValidScopeIdentifier,
  normalizeScopePath,
  UNSUPPORTED_SCOPE_FIELD,
} from './context.js';
import type {
  AuthenticatedAuthContext,
  AuthorizationDecision,
  PolicyEvaluatorObject,
  TenantScope,
} from './types.js';

export interface RolePermissionOptions {
  readonly mode?: 'any' | 'all';
}

function toReadonlyList<T extends string>(value: T | readonly T[]): readonly T[] {
  return typeof value === 'string' ? [value] : value;
}

export function requireRole<
  TRole extends string = string,
  TPermission extends string = string,
>(
  roleOrRoles: NoInfer<TRole> | readonly NoInfer<TRole>[],
  options?: RolePermissionOptions
): PolicyEvaluatorObject<TRole, TPermission> {
  const required = toReadonlyList(roleOrRoles);
  const mode = options?.mode ?? 'any';
  return {
    name: 'requireRole',
    evaluate(_ctx, auth): AuthorizationDecision {
      if (required.length === 0) {
        return { allow: false, reasonCode: 'AUTHZ_DENIED', reason: 'No required roles configured' };
      }
      const roles = auth.roles;
      const allowed =
        mode === 'all'
          ? required.every((r) => roles.includes(r))
          : required.some((r) => roles.includes(r));
      if (allowed) return true;
      return {
        allow: false,
        reasonCode: 'AUTHZ_DENIED',
        reason: `Missing required role (${mode}: ${required.join(', ')})`,
      };
    },
  };
}

export function requirePermission<
  TPermission extends string = string,
  TRole extends string = string,
>(
  permissionOrPermissions: NoInfer<TPermission> | readonly NoInfer<TPermission>[],
  options?: RolePermissionOptions
): PolicyEvaluatorObject<TRole, TPermission> {
  const required = toReadonlyList(permissionOrPermissions);
  const mode = options?.mode ?? 'all';
  return {
    name: 'requirePermission',
    evaluate(_ctx, auth): AuthorizationDecision {
      if (required.length === 0) {
        return {
          allow: false,
          reasonCode: 'AUTHZ_DENIED',
          reason: 'No required permissions configured',
        };
      }
      const permissions = auth.permissions;
      const allowed =
        mode === 'all'
          ? required.every((p) => permissions.includes(p))
          : required.some((p) => permissions.includes(p));
      if (allowed) return true;
      return {
        allow: false,
        reasonCode: 'AUTHZ_DENIED',
        reason: `Missing required permission (${mode}: ${required.join(', ')})`,
      };
    },
  };
}

const SCOPE_FIELDS = ['tenantId'] as const;
const PATH_MISMATCH: AuthorizationDecision = Object.freeze({
  allow: false,
  reasonCode: 'AUTHZ_SCOPE_DENIED',
  reason: 'Scope mismatch on path',
  crossTenant: false,
});

export function requireScope<
  TRole extends string = string,
  TPermission extends string = string,
>(
  expected:
    | Partial<TenantScope>
    | ((
        ctx: Context,
        auth: AuthenticatedAuthContext<TRole, TPermission>
      ) => Partial<TenantScope> | undefined)
): PolicyEvaluatorObject<TRole, TPermission> {
  return {
    name: 'requireScope',
    evaluate(ctx, auth): AuthorizationDecision {
      const target = typeof expected === 'function' ? expected(ctx, auth) : expected;
      const rawTarget: unknown = target;
      if (rawTarget === undefined || rawTarget === null || typeof rawTarget !== 'object') {
        return {
          allow: false,
          reasonCode: 'AUTHZ_SCOPE_DENIED',
          reason: 'Required scope could not be determined',
        };
      }
      const safeTarget = rawTarget as Partial<TenantScope>;
      const actual = auth.scope;
      if (actual === undefined) {
        return {
          allow: false,
          reasonCode: 'AUTHZ_SCOPE_DENIED',
          reason: 'Authenticated context has no canonical tenant scope',
        };
      }
      if (hasUnsupportedScopeField(safeTarget)) {
        return { allow: false, reasonCode: 'AUTHZ_SCOPE_DENIED', reason: UNSUPPORTED_SCOPE_FIELD };
      }
      let checked = 0;
      for (const field of SCOPE_FIELDS) {
        if (!Object.hasOwn(safeTarget, field)) continue;
        const expectedValue = safeTarget[field];
        if (expectedValue === undefined) continue;
        if (!isValidScopeIdentifier(expectedValue)) {
          return {
            allow: false,
            reasonCode: 'AUTHZ_SCOPE_DENIED',
            reason: `Invalid scope identifier on ${field}`,
            crossTenant: true,
          };
        }
        checked += 1;
        if (actual[field] !== expectedValue) {
          return {
            allow: false,
            reasonCode: 'AUTHZ_SCOPE_DENIED',
            reason: `Scope mismatch on ${field}`,
            crossTenant: true,
          };
        }
      }
      const targetPath = Object.hasOwn(safeTarget, 'path') ? safeTarget.path : undefined;
      if (targetPath !== undefined) {
        if (!Object.hasOwn(safeTarget, 'tenantId') || safeTarget.tenantId === undefined) {
          return {
            allow: false,
            reasonCode: 'AUTHZ_SCOPE_DENIED',
            reason: 'Scope path requires a tenantId',
            crossTenant: true,
          };
        }
        let covered: boolean;
        try {
          covered = grantCoversScopePath(actual, normalizeScopePath(targetPath));
        } catch (cause) {
          return {
            allow: false,
            reasonCode: 'AUTHZ_SCOPE_DENIED',
            reason: cause instanceof Error ? cause.message : 'Invalid scope path',
          };
        }
        return covered ? true : PATH_MISMATCH;
      }
      if (checked === 0) {
        return {
          allow: false,
          reasonCode: 'AUTHZ_SCOPE_DENIED',
          reason: 'Required scope contains no valid scope fields',
        };
      }
      // A target without a path names the tenant root, which a sub-scoped grant does not cover.
      const grantedPath: unknown = actual.path;
      if (grantedPath !== undefined && !(Array.isArray(grantedPath) && grantedPath.length === 0)) {
        return PATH_MISMATCH;
      }
      return true;
    },
  };
}

export function grantedScopes<
  TRole extends string = string,
  TPermission extends string = string,
>(
  auth: AuthenticatedAuthContext<TRole, TPermission>,
  filter?: { readonly role?: TRole; readonly permission?: TPermission }
): readonly TenantScopePath[] {
  const grants = auth.grants;
  if (grants === undefined || grants.length === 0) return Object.freeze([]);
  const seen = new Set<string>();
  const out: TenantScopePath[] = [];
  for (const grant of grants) {
    if (filter?.role !== undefined && !grant.roles.includes(filter.role)) continue;
    if (filter?.permission !== undefined && !grant.permissions.includes(filter.permission)) continue;
    const key = `${String(grant.tenantId.length)}:${grant.tenantId}|${grant.path.map((n) => `${String(n.kind.length)}:${n.kind}=${String(n.id.length)}:${n.id}`).join('/')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(Object.freeze({ tenantId: grant.tenantId, path: grant.path }));
  }
  return Object.freeze(out);
}

export function forbidImpersonation<
  TRole extends string = string,
  TPermission extends string = string,
>(): PolicyEvaluatorObject<TRole, TPermission> {
  return {
    name: 'forbidImpersonation',
    evaluate(_ctx, auth): AuthorizationDecision {
      if (auth.impersonation !== undefined) {
        return {
          allow: false,
          reasonCode: 'AUTH_IMPERSONATION_FORBIDDEN',
          reason: 'Impersonated sessions are forbidden for this endpoint',
        };
      }
      return true;
    },
  };
}
