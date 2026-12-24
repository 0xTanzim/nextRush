import { ROUTE_AUTH_POLICIES, type RouteAuthPolicy } from '@nextrush/types';

export const DEFAULT_MAX_PROTO_DEPTH = 16;

const VALID_AUTH_POLICIES: ReadonlySet<string> = new Set<string>(ROUTE_AUTH_POLICIES);

export type DescriptorChainResult =
  | { readonly status: 'found'; readonly descriptor: PropertyDescriptor; readonly isOwn: boolean }
  | { readonly status: 'absent' }
  | { readonly status: 'depth-exceeded' }
  | { readonly status: 'error'; readonly error: unknown };

export function readDescriptorChain(
  target: object,
  key: PropertyKey,
  maxDepth = DEFAULT_MAX_PROTO_DEPTH,
): DescriptorChainResult {
  let cur: object | null = target;
  for (let depth = 0; cur !== null && depth < maxDepth; depth++) {
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(cur, key);
    } catch (error) {
      return { status: 'error', error };
    }
    if (descriptor !== undefined) {
      return { status: 'found', descriptor, isOwn: depth === 0 };
    }
    try {
      cur = Object.getPrototypeOf(cur) as object | null;
    } catch (error) {
      return { status: 'error', error };
    }
  }
  if (cur !== null) {
    return { status: 'depth-exceeded' };
  }
  return { status: 'absent' };
}

export function readDataProperty(
  target: object,
  key: PropertyKey,
  maxDepth = DEFAULT_MAX_PROTO_DEPTH,
): unknown {
  const result = readDescriptorChain(target, key, maxDepth);
  if (result.status !== 'found') return undefined;
  return 'value' in result.descriptor ? result.descriptor.value : undefined;
}

export function isPlainMetadataContainer(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  try {
    return !(
      Array.isArray(value) ||
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof Map ||
      value instanceof Set ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    );
  } catch {
    return false;
  }
}

export function isRouteAuthPolicy(value: unknown): value is RouteAuthPolicy {
  return typeof value === 'string' && VALID_AUTH_POLICIES.has(value);
}

export type CanonicalAuthPolicyRead =
  | { readonly status: 'absent' }
  | { readonly status: 'valid'; readonly value: RouteAuthPolicy }
  | { readonly status: 'invalid'; readonly raw: unknown; readonly reason: string }
  | { readonly status: 'accessor'; readonly isOwn: boolean; readonly reason: string }
  | { readonly status: 'hostile'; readonly reason: string };

export interface ReadCanonicalAuthPolicyOptions {
  readonly maxDepth?: number;
}

export function readCanonicalAuthPolicy(
  metadata: unknown,
  options?: ReadCanonicalAuthPolicyOptions,
): CanonicalAuthPolicyRead {
  if (metadata === undefined || metadata === null) {
    return { status: 'absent' };
  }
  if (!isPlainMetadataContainer(metadata)) {
    return { status: 'hostile', reason: 'non-plain metadata container' };
  }
  const chain = readDescriptorChain(metadata, 'authPolicy', options?.maxDepth);
  if (chain.status === 'absent') {
    return { status: 'absent' };
  }
  if (chain.status === 'depth-exceeded') {
    return { status: 'hostile', reason: 'prototype depth limit exceeded' };
  }
  if (chain.status === 'error') {
    return { status: 'hostile', reason: 'metadata descriptor inspection threw' };
  }
  const { descriptor, isOwn } = chain;
  if (descriptor.get !== undefined || descriptor.set !== undefined) {
    return { status: 'accessor', isOwn, reason: 'authPolicy is defined as an accessor' };
  }
  if (descriptor.value === undefined) {
    return { status: 'absent' };
  }
  if (!isRouteAuthPolicy(descriptor.value)) {
    return {
      status: 'invalid',
      raw: descriptor.value,
      reason: 'authPolicy is not a recognized RouteAuthPolicy string',
    };
  }
  return { status: 'valid', value: descriptor.value };
}

export function isAuthPolicyPreserved(
  prev: RouteAuthPolicy,
  next: RouteAuthPolicy | undefined,
): boolean {
  if (next === undefined) return false;
  if (prev === next || prev === 'public') return true;
  return prev === 'authenticated' && next === 'authorized';
}
