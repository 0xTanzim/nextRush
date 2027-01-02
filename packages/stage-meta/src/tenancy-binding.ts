import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { hasCtlChar } from '@nextrush/http-codec/text';
import type { ScopeNode } from '@nextrush/types';
import { TENANT_CONTEXT_KEY } from './symbols.js';

export const MAX_TENANT_ID_LENGTH = 128;
export const MAX_SCOPE_DEPTH = 16;

export interface AmbientTenantBinding {
  readonly tenantId: string;
  readonly path: readonly ScopeNode[];
  readonly region?: string;
  readonly cell?: string;
}

export interface ScopeBindingMismatch {
  readonly reason: 'tenant_mismatch' | 'path_mismatch' | 'invalid_scope';
  readonly ambientTenantId: string;
  readonly authTenantId: string;
}

export interface ScopeGrantLike {
  readonly tenantId: string;
  readonly path: readonly ScopeNode[];
  readonly inherit?: boolean;
}

interface RawScope {
  readonly tenantId?: unknown;
  readonly path?: unknown;
}

interface RawNode {
  readonly kind?: unknown;
  readonly id?: unknown;
}

const EMPTY_PATH: readonly ScopeNode[] = /* @__PURE__ */ Object.freeze([]);
const KNOWN_SCOPE_KEYS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  'tenantId',
  'path',
  'metadata',
]);
const LEGACY_SCOPE_KEYS: readonly string[] = /* @__PURE__ */ Object.freeze([
  'orgId',
  'branchId',
  'workspaceId',
]);

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_TENANT_ID_LENGTH &&
    value.trim() === value &&
    value.isWellFormed() &&
    !hasCtlChar(value) &&
    !isForbiddenProtoKey(value)
  );
}

function asRecord(value: unknown): (RawScope & RawNode) | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}

function readOwn(record: object, key: string): unknown {
  return Object.hasOwn(record, key) ? (record as Record<string, unknown>)[key] : undefined;
}

function hasInherited(record: object, key: string): boolean {
  return !Object.hasOwn(record, key) && key in record;
}

function readNode(value: unknown): ScopeNode | undefined {
  const node = asRecord(value);
  if (node === undefined || !Object.hasOwn(node, 'kind') || !Object.hasOwn(node, 'id')) {
    return undefined;
  }
  const kind = readOwn(node, 'kind');
  const id = readOwn(node, 'id');
  return isIdentifier(kind) && isIdentifier(id) ? Object.freeze({ kind, id }) : undefined;
}

function readPath(record: RawScope, requireOwn: boolean): readonly ScopeNode[] | undefined {
  if (hasInherited(record, 'path')) return undefined;
  const raw = readOwn(record, 'path');
  if (raw === undefined) return requireOwn ? undefined : EMPTY_PATH;
  if (!Array.isArray(raw)) return undefined;
  const nodes: readonly unknown[] = raw;
  const length = nodes.length;
  if (length === 0) return EMPTY_PATH;
  if (length > MAX_SCOPE_DEPTH) return undefined;
  const path: ScopeNode[] = [];
  for (let i = 0; i < length; i++) {
    const node = readNode(nodes[i]);
    if (node === undefined) return undefined;
    path.push(node);
  }
  return Object.freeze(path);
}

function hasOnlyKnownScopeKeys(scope: object): boolean {
  for (const key of Object.getOwnPropertyNames(scope)) {
    if (!KNOWN_SCOPE_KEYS.has(key)) return false;
  }
  for (const key of KNOWN_SCOPE_KEYS) {
    if (hasInherited(scope, key)) return false;
  }
  for (const key of LEGACY_SCOPE_KEYS) {
    if (hasInherited(scope, key)) return false;
  }
  return true;
}

export function readAmbientTenantBinding(
  state: Record<string | symbol, unknown>
): AmbientTenantBinding | undefined {
  const container: unknown = state;
  if (typeof container !== 'object' || container === null) return undefined;
  if (!Object.hasOwn(state, TENANT_CONTEXT_KEY)) return undefined;
  const raw = asRecord(state[TENANT_CONTEXT_KEY]);
  if (raw === undefined) return undefined;
  const tenantId = readOwn(raw, 'tenantId');
  if (!isIdentifier(tenantId)) return undefined;
  const path = readPath(raw, false);
  if (path === undefined) return undefined;
  const rawRegion = readOwn(raw, 'region');
  const region = isIdentifier(rawRegion) ? rawRegion : undefined;
  const rawCell = readOwn(raw, 'cell');
  const cell = isIdentifier(rawCell) ? rawCell : undefined;
  return Object.freeze({
    tenantId,
    path,
    ...(region !== undefined ? { region } : {}),
    ...(cell !== undefined ? { cell } : {}),
  });
}

export function bindingCoversPath(
  grant: ScopeGrantLike,
  targetTenantId: string,
  targetPath: readonly ScopeNode[]
): boolean {
  const rawGrant: unknown = grant;
  const record = asRecord(rawGrant);
  if (record === undefined) return false;
  if (!Object.hasOwn(record, 'tenantId') || !Object.hasOwn(record, 'path')) return false;
  if (hasInherited(record, 'inherit')) return false;
  const grantTenantId = readOwn(record, 'tenantId');
  if (!isIdentifier(grantTenantId) || !isIdentifier(targetTenantId)) return false;
  if (grantTenantId !== targetTenantId) return false;
  const grantPath = readPath(record, true);
  if (grantPath === undefined) return false;
  if (!Array.isArray(targetPath) || targetPath.length > MAX_SCOPE_DEPTH) return false;
  const inherit = readOwn(record, 'inherit');
  if (inherit !== undefined && typeof inherit !== 'boolean') return false;
  if (inherit === false) {
    if (grantPath.length !== targetPath.length) return false;
  } else if (grantPath.length > targetPath.length) {
    return false;
  }
  for (let i = 0; i < grantPath.length; i++) {
    const gNode = grantPath[i];
    const tNode = readNode(targetPath[i]);
    if (gNode === undefined || tNode === undefined) return false;
    if (gNode.kind !== tNode.kind || gNode.id !== tNode.id) return false;
  }
  return true;
}

export function checkTenantAuthScopeBinding(
  ambient: AmbientTenantBinding | undefined,
  authScope: RawScope | undefined
): ScopeBindingMismatch | null {
  if (ambient === undefined || authScope === undefined) return null;
  const ambientTenantId = ambient.tenantId;
  const scope = asRecord(authScope);
  const authTenantId = scope === undefined ? undefined : readOwn(scope, 'tenantId');
  if (scope === undefined || !isIdentifier(authTenantId)) {
    return { reason: 'invalid_scope', ambientTenantId, authTenantId: '' };
  }
  if (!hasOnlyKnownScopeKeys(scope)) {
    return { reason: 'invalid_scope', ambientTenantId, authTenantId };
  }
  const authPath = readPath(scope, false);
  const ambientRecord = asRecord(ambient);
  const ambientPath = ambientRecord === undefined ? undefined : readPath(ambientRecord, false);
  if (authPath === undefined || ambientPath === undefined) {
    return { reason: 'invalid_scope', ambientTenantId, authTenantId };
  }
  if (ambientTenantId !== authTenantId) {
    return { reason: 'tenant_mismatch', ambientTenantId, authTenantId };
  }
  if (!bindingCoversPath({ tenantId: authTenantId, path: authPath }, ambientTenantId, ambientPath)) {
    return { reason: 'path_mismatch', ambientTenantId, authTenantId };
  }
  return null;
}
