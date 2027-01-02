export interface ScopeNode<K extends string = string> {
  readonly kind: K;
  readonly id: string;
}

export interface TenantScopePath<K extends string = string> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
}

export interface Tenant<TData = Record<string, unknown>, K extends string = string> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
  readonly data: Readonly<TData>;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export interface ScopedGrant<
  TRole extends string = string,
  TPermission extends string = string,
  K extends string = string,
> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
  readonly roles: readonly TRole[];
  readonly permissions: readonly TPermission[];
  readonly inherit?: boolean;
}

export interface ScopedGrantInput<
  TRole extends string = string,
  TPermission extends string = string,
  K extends string = string,
> {
  readonly tenantId: string;
  readonly path?: readonly ScopeNode<K>[];
  readonly roles?: readonly TRole[];
  readonly permissions?: readonly TPermission[];
  readonly inherit?: boolean;
}
