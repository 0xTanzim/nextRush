import type { Middleware } from '@nextrush/types';

export interface AcceptQueryOptions {
  readonly allowEmptyBody?: boolean;
}

export type AcceptQueryGuardFactory = (
  normalizedTypes: readonly string[],
  options?: AcceptQueryOptions
) => Middleware;

export const ACCEPT_QUERY_GUARD: unique symbol = Symbol('nextrush.acceptQueryGuard');
export const ACCEPT_QUERY_OPTIONS: unique symbol = Symbol('nextrush.acceptQueryOptions');
export const ACCEPT_QUERY_FACTORY: unique symbol = Symbol('nextrush.acceptQueryFactory');
