import type { CompiledRouteIR, CompiledSlot, Context, HttpMethod } from '@nextrush/types';
import { matchesFoldedMountPrefix, type MountOwnershipAssignment } from './mount-ownership';

export interface CanonicalCarrier extends Context {
  _canonicalValuePath?: string;
  _canonicalForPath?: string;
  _guardCache?: GuardMatchCache;
}

export interface GuardMatchCache {
  inputMethod: HttpMethod;
  inputPath: string;
  slot: CompiledSlot | undefined;
  canonicalPath: string;
  originalPath: string | undefined;
  params: Record<string, string>;
  canonicalValuePath: string | undefined;
  canonicalForPath: string | undefined;
}

export const GUARD_MATCH_CACHE = new WeakMap<Context, GuardMatchCache>();

export function getGuardMatchCache(ctx: Context): GuardMatchCache | undefined {
  return '_guardCache' in ctx
    ? (ctx as CanonicalCarrier)._guardCache
    : GUARD_MATCH_CACHE.get(ctx);
}

export function clearGuardMatchCache(ctx: Context): void {
  if ('_guardCache' in ctx) {
    (ctx as CanonicalCarrier)._guardCache = undefined;
  } else {
    GUARD_MATCH_CACHE.delete(ctx);
  }
}

export function setGuardMatchCache(
  ctx: Context,
  inputMethod: HttpMethod,
  inputPath: string,
  slot: CompiledSlot | undefined,
  canonicalPath: string,
  originalPath: string | undefined,
  params: Record<string, string>,
  canonicalValuePath: string | undefined,
  canonicalForPath: string | undefined
): void {
  if ('_guardCache' in ctx) {
    const carrier = ctx as CanonicalCarrier;
    const existing = carrier._guardCache;
    if (existing !== undefined) {
      existing.inputMethod = inputMethod;
      existing.inputPath = inputPath;
      existing.slot = slot;
      existing.canonicalPath = canonicalPath;
      existing.originalPath = originalPath;
      existing.params = params;
      existing.canonicalValuePath = canonicalValuePath;
      existing.canonicalForPath = canonicalForPath;
      return;
    }
    carrier._guardCache = {
      inputMethod,
      inputPath,
      slot,
      canonicalPath,
      originalPath,
      params,
      canonicalValuePath,
      canonicalForPath,
    };
    return;
  }
  GUARD_MATCH_CACHE.set(ctx, {
    inputMethod,
    inputPath,
    slot,
    canonicalPath,
    originalPath,
    params,
    canonicalValuePath,
    canonicalForPath,
  });
}
const FOLDED_PREFIXES_CACHE = new WeakMap<MountOwnershipAssignment, readonly string[]>();
const FOLDED_ROUTE_PREFIX_CACHE = new WeakMap<CompiledRouteIR, string>();
const CASE_SENSITIVE_ASSIGNMENTS = new WeakSet<MountOwnershipAssignment>();

export function markAssignmentCaseSensitive(assignment: MountOwnershipAssignment): void {
  CASE_SENSITIVE_ASSIGNMENTS.add(assignment);
}

export function getFoldedPrefixes(
  assignment: MountOwnershipAssignment,
  caseSensitive?: boolean
): readonly string[] {
  if (caseSensitive ?? CASE_SENSITIVE_ASSIGNMENTS.has(assignment)) {
    return assignment.spec.prefixes;
  }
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
  foldedPrefixes: readonly string[],
  caseSensitive?: boolean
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
  if (caseSensitive ?? CASE_SENSITIVE_ASSIGNMENTS.has(assignment)) {
    return matchesFoldedMountPrefix(rawPrefix, foldedPrefixes);
  }
  let folded = FOLDED_ROUTE_PREFIX_CACHE.get(route);
  if (folded === undefined) {
    folded = rawPrefix.toLowerCase();
    FOLDED_ROUTE_PREFIX_CACHE.set(route, folded);
  }
  return matchesFoldedMountPrefix(folded, foldedPrefixes);
}

export function guardOwnsRoute(
  assignment: MountOwnershipAssignment,
  route: CompiledRouteIR,
  caseSensitive?: boolean
): boolean {
  return guardOwnsRouteWithPrefixes(
    assignment,
    route,
    getFoldedPrefixes(assignment, caseSensitive),
    caseSensitive
  );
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
