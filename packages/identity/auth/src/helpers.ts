import type { Context } from '@nextrush/types';
import { isValidScopeIdentifier } from './context.js';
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

const SCOPE_FIELDS = ['tenantId', 'orgId', 'branchId', 'workspaceId'] as const;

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
            crossTenant: field === 'tenantId',
          };
        }
        checked += 1;
        if (actual[field] !== expectedValue) {
          return {
            allow: false,
            reasonCode: 'AUTHZ_SCOPE_DENIED',
            reason: `Scope mismatch on ${field}`,
            crossTenant: field === 'tenantId',
          };
        }
      }
      if (checked === 0) {
        return {
          allow: false,
          reasonCode: 'AUTHZ_SCOPE_DENIED',
          reason: 'Required scope contains no valid scope fields',
        };
      }
      return true;
    },
  };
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
