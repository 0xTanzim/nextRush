import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { hasCtlChar } from '@nextrush/http-codec/text';
import { MAX_SCOPE_DEPTH, MAX_TENANT_ID_LENGTH } from '@nextrush/stage-meta';
import type { ScopeNode, TenantScopePath } from '@nextrush/types';
import { configError, invalidIdError } from './errors.js';
import type { TenantRef } from './types.js';

export const MAX_ID_LENGTH = MAX_TENANT_ID_LENGTH;
export const MAX_DOMAIN_LENGTH = 253;

export interface SignedTrustHook {
  readonly source: string;
  readonly mode: 'load' | 'claims';
  readonly verify: (token: string) => Promise<{
    readonly tid: string;
    readonly path: readonly ScopeNode[];
    readonly ver?: number;
    readonly region?: string;
    readonly cell?: string;
    readonly sub?: string;
    readonly data?: unknown;
  }>;
}

const SIGNED_HOOKS = new WeakMap<object, SignedTrustHook>();
const SELECTOR_KINDS = new WeakMap<object, string>();

export function registerSignedTrustHook(selector: object, hook: SignedTrustHook): void {
  SIGNED_HOOKS.set(selector, hook);
}

export function getSignedTrustHook(selector: object): SignedTrustHook | undefined {
  return SIGNED_HOOKS.get(selector);
}

export function registerSelectorKind(selector: object, kind: string): void {
  SELECTOR_KINDS.set(selector, kind);
}

export function getSelectorKind(selector: object): string | undefined {
  return SELECTOR_KINDS.get(selector);
}
const ID_RE = /^[A-Za-z0-9._:@-]+$/;
const SOURCE_RE = /^[A-Za-z0-9._:@/-]+$/;
export const EMPTY_PATH: readonly ScopeNode<never>[] = /* @__PURE__ */ Object.freeze([]);

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isId(value: unknown, maxLength = MAX_ID_LENGTH): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    ID_RE.test(value) &&
    value !== '.' &&
    !value.includes('..') &&
    !isForbiddenProtoKey(value)
  );
}

export function isSource(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_DOMAIN_LENGTH &&
    SOURCE_RE.test(value) &&
    !isForbiddenProtoKey(value)
  );
}

export function isRegionOrCell(value: unknown): value is string {
  return isId(value, MAX_ID_LENGTH);
}

export function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readPath<K extends string = string>(raw: unknown): readonly ScopeNode<K>[] | undefined {
  if (raw === undefined) return EMPTY_PATH;
  if (!Array.isArray(raw)) return undefined;
  const nodes: readonly unknown[] = raw;
  if (nodes.length === 0) return EMPTY_PATH;
  if (nodes.length > MAX_SCOPE_DEPTH) return undefined;
  const path: ScopeNode<K>[] = [];
  for (const node of nodes) {
    if (!isRecord(node)) return undefined;
    const { kind, id } = node;
    if (!isId(kind) || !isId(id)) return undefined;
    path.push(Object.freeze({ kind: kind as K, id }));
  }
  return Object.freeze(path);
}

export function isStrictPathExtension(
  parent: readonly ScopeNode[],
  next: readonly ScopeNode[],
  expectedKind: string
): boolean {
  if (next.length <= parent.length || next.length > MAX_SCOPE_DEPTH) return false;
  for (let i = 0; i < parent.length; i++) {
    const prevNode = parent[i];
    const nextNode = next[i];
    if (prevNode === undefined || nextNode === undefined) return false;
    if (prevNode.kind !== nextNode.kind || prevNode.id !== nextNode.id) return false;
  }
  const tail = next[next.length - 1];
  return tail?.kind === expectedKind;
}

export function pathsEqual(a: readonly ScopeNode[], b: readonly ScopeNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (left === undefined || right === undefined) return false;
    if (left.kind !== right.kind || left.id !== right.id) return false;
  }
  return true;
}

export function makeRef<TSource extends string = string>(source: TSource, value: string): TenantRef<TSource> {
  return Object.freeze({ source, value });
}

export function readRef(raw: unknown): TenantRef {
  if (!isRecord(raw)) throw invalidIdError();
  const { source, value } = raw;
  if (!isSource(source) || !isId(value, MAX_DOMAIN_LENGTH)) {
    throw invalidIdError();
  }
  return makeRef(source, value);
}

export function frame(part: string): string {
  return `${String(part.length)}:${part}:`;
}

export function frameRef(ref: TenantRef): string {
  return frame(ref.source) + frame(ref.value);
}

export function framePath(path: readonly ScopeNode[]): string {
  let out = `${String(path.length)}:`;
  for (const node of path) {
    out += frame(node.kind) + frame(node.id);
  }
  return out;
}

export function frameScopeKey(
  tenantId: string,
  version: number | undefined,
  parentPath: readonly ScopeNode[],
  kind: string,
  value: string
): string {
  return `${frame(tenantId)}${frame(String(version ?? 0))}${framePath(parentPath)}${frame(kind)}${frame(value)}`;
}

function isKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.isWellFormed() &&
    !hasCtlChar(value) &&
    !isForbiddenProtoKey(value)
  );
}

export function tenantKey(
  target: string | TenantScopePath,
  namespace: string,
  key: string
): string {
  if (!isId(namespace)) throw invalidIdError('Invalid namespace for tenantKey()');
  if (!isKey(key)) throw invalidIdError('Invalid key for tenantKey()');
  if (typeof target === 'string') {
    if (!isId(target)) throw invalidIdError('Invalid tenantId for tenantKey()');
    return `t:${frame(target)}${frame(namespace)}${key}`;
  }
  if (!isRecord(target) || !isId(target.tenantId)) {
    throw invalidIdError('Invalid tenantId for tenantKey()');
  }
  const path = readPath(target.path);
  if (path === undefined) throw invalidIdError('Invalid tenant path for tenantKey()');
  if (path.length === 0) {
    return `t:${frame(target.tenantId)}${frame(namespace)}${key}`;
  }
  return `s:${frame(target.tenantId)}${framePath(path)}${frame(namespace)}${key}`;
}

export function readOptions(value: unknown, label: string): Readonly<Record<string, unknown>> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw configError(`${label} options must be an object.`);
  return value;
}

export function readFlag(value: unknown, label: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw configError(`${label} must be a boolean.`);
  return value;
}

export function readList(value: unknown, label: string): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw configError(`${label} must be an array.`);
  return Array.from(value as readonly unknown[]);
}

export function readCount(value: unknown, label: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw configError(`${label} must be an integer between 1 and ${String(max)}.`);
  }
  return value;
}
