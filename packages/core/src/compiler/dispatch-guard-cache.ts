import type { CompiledRouteIR, CompiledSlot, Context, HttpMethod } from '@nextrush/types';
import { matchesFoldedMountPrefix, type MountOwnershipAssignment } from './mount-ownership';

export interface CanonicalCarrier extends Context {
  _canonicalValuePath?: string;
  _canonicalForPath?: string;
}

export interface GuardMatchCache {
  readonly inputMethod: HttpMethod;
  readonly inputPath: string;
  readonly slot: CompiledSlot | undefined;
  readonly canonicalPath: string;
  readonly originalPath: string | undefined;
  readonly params: Record<string, string>;
  readonly canonicalValuePath: string | undefined;
  readonly canonicalForPath: string | undefined;
}

export const GUARD_MATCH_CACHE = new WeakMap<Context, GuardMatchCache>();
const FOLDED_PREFIXES_CACHE = new WeakMap<MountOwnershipAssignment, readonly string[]>();
const FOLDED_ROUTE_PREFIX_CACHE = new WeakMap<CompiledRouteIR, string>();

export function getFoldedPrefixes(assignment: MountOwnershipAssignment): readonly string[] {
  let folded = FOLDED_PREFIXES_CACHE.get(assignment);
  if (folded === undefined) {
    folded = assignment.spec.prefixes.map((p) => p.toLowerCase());
    FOLDED_PREFIXES_CACHE.set(assignment, folded);
  }
  return folded;
}

export function guardOwnsRouteWithPrefixes(
  assignment: MountOwnershipAssignment,
  route: CompiledRouteIR,
  foldedPrefixes: readonly string[]
): boolean {
  if (assignment.patterns !== undefined) {
    if (route.id >= 2 && assignment.routeIds.size === assignment.patterns.size) {
      return assignment.routeIds.has(route.id);
    }
    return assignment.patterns.has(`${route.method} ${route.pattern}`);
  }
  if (assignment.routeIds.size > 0 && assignment.routeIds.has(route.id)) {
    return true;
  }
  const rawPrefix = route.mountPrefix;
  if (rawPrefix === undefined) return false;
  let folded = FOLDED_ROUTE_PREFIX_CACHE.get(route);
  if (folded === undefined) {
    folded = rawPrefix.toLowerCase();
    FOLDED_ROUTE_PREFIX_CACHE.set(route, folded);
  }
  return matchesFoldedMountPrefix(folded, foldedPrefixes);
}

export function guardOwnsRoute(
  assignment: MountOwnershipAssignment,
  route: CompiledRouteIR
): boolean {
  return guardOwnsRouteWithPrefixes(assignment, route, getFoldedPrefixes(assignment));
}

export function applyCachedMatch(carrier: CanonicalCarrier, cached: GuardMatchCache): void {
  if (carrier.path !== cached.canonicalPath) {
    (carrier as { path: string }).path = cached.canonicalPath;
  }
  if (carrier.originalPath !== cached.originalPath) {
    (carrier as { originalPath?: string }).originalPath = cached.originalPath;
  }
  if (carrier.params !== cached.params) {
    (carrier as { params: Record<string, string> }).params = cached.params;
  }
  carrier._canonicalValuePath = cached.canonicalValuePath;
  carrier._canonicalForPath = cached.canonicalForPath;
}
