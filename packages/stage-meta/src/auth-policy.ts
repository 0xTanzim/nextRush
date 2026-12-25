import type { RouteAuthPolicy } from '@nextrush/types';
import { isPlainMetadataContainer, readDescriptorChain } from '@nextrush/http-codec/metadata';
import { ROUTE_AUTH_POLICIES } from './constants.js';

const VALID_AUTH_POLICIES: ReadonlySet<string> = /* @__PURE__ */ new Set<string>(
  ROUTE_AUTH_POLICIES
);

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
  options?: ReadCanonicalAuthPolicyOptions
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
  next: RouteAuthPolicy | undefined
): boolean {
  if (next === undefined) return false;
  if (prev === next || prev === 'public') return true;
  return prev === 'authenticated' && next === 'authorized';
}
