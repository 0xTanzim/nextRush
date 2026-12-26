export interface MountGuardSpec {
  readonly index: number;
  readonly prefixes: readonly string[];
  readonly patterns?: readonly string[];
  readonly ordinals?: readonly number[];
}

export interface MountOwnershipRoute {
  readonly id?: number;
  readonly method: string;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly mountOrdinal?: number;
}

export interface MountOwnershipAssignment {
  readonly spec: MountGuardSpec;
  readonly patterns: ReadonlySet<string> | undefined;
  readonly routeIds: ReadonlySet<number>;
}

export function matchesFoldedMountPrefix(
  hitPrefix: string | undefined,
  foldedPrefixes: readonly string[],
  allowRootWildcard = true
): boolean {
  if (hitPrefix === undefined) return false;
  for (const p of foldedPrefixes) {
    if (p === '/') {
      if (allowRootWildcard || hitPrefix === '/') return true;
    } else if (hitPrefix === p || hitPrefix.startsWith(`${p}/`)) {
      return true;
    }
  }
  return false;
}

export function assignMountOwnership(
  routes: readonly MountOwnershipRoute[],
  specs: readonly MountGuardSpec[],
  maxIndex = Number.POSITIVE_INFINITY,
  caseSensitive = false
): MountOwnershipAssignment[] {
  const assigned = new Set<string>();
  const explicitlyClaimed = new Set<string>();
  const allSpecPatterns = new Set<string>();
  const lastClaimSpecIndex = new Map<string, number>();
  const hasOrdinals = routes.some((r) => r.mountOrdinal !== undefined);

  const routeByKey = new Map<string, MountOwnershipRoute>();
  for (const route of routes) {
    routeByKey.set(`${route.method} ${route.pattern}`, route);
  }

  let ordinalCursor = 0;
  const specOrdinals: Set<number>[] = [];
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    const ordinals = new Set<number>();
    if (spec.index <= maxIndex) {
      if (spec.ordinals !== undefined) {
        for (const ord of spec.ordinals) ordinals.add(ord);
        for (const ord of spec.ordinals) if (ord >= ordinalCursor) ordinalCursor = ord + 1;
      } else if (spec.patterns === undefined || spec.patterns.length > 0) {
        for (const _prefix of spec.prefixes) ordinals.add(ordinalCursor++);
      }
      if (spec.patterns !== undefined) {
        for (const key of spec.patterns) {
          allSpecPatterns.add(key);
          lastClaimSpecIndex.set(key, si);
        }
      }
    }
    specOrdinals.push(ordinals);
  }

  const specFoldedPrefixes = new Array<readonly string[]>(specs.length);
  const specResolvedKeys = new Array<string[] | undefined>(specs.length);
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    const foldedPrefixes = caseSensitive ? spec.prefixes : spec.prefixes.map((p) => p.toLowerCase());
    specFoldedPrefixes[si] = foldedPrefixes;
    if (spec.patterns !== undefined) {
      const ordinals = specOrdinals[si]!;
      const resolved: string[] = [];
      for (const key of spec.patterns) {
        if (lastClaimSpecIndex.get(key) !== si) continue;
        const route = routeByKey.get(key);
        const routePrefix = route === undefined ? undefined : caseSensitive ? route.mountPrefix : route.mountPrefix?.toLowerCase();
        if (route === undefined || !matchesFoldedMountPrefix(routePrefix, foldedPrefixes)) {
          continue;
        }
        if (
          spec.ordinals !== undefined &&
          spec.ordinals.length > 0 &&
          (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal))
        ) {
          continue;
        }
        if (hasOrdinals && route.mountOrdinal !== undefined && !ordinals.has(route.mountOrdinal)) {
          continue;
        }
        explicitlyClaimed.add(key);
        resolved.push(key);
      }
      specResolvedKeys[si] = resolved;
    }
  }

  const assignments: MountOwnershipAssignment[] = [];
  const routeKeys = new Array<string>(routes.length);
  const routeFoldedPrefixes = new Array<string | undefined>(routes.length);
  const routesByOrdinal = hasOrdinals ? new Map<number, number[]>() : undefined;
  for (let ri = 0; ri < routes.length; ri++) {
    const route = routes[ri]!;
    routeKeys[ri] = `${route.method} ${route.pattern}`;
    routeFoldedPrefixes[ri] = caseSensitive ? route.mountPrefix : route.mountPrefix?.toLowerCase();
    if (routesByOrdinal !== undefined && route.mountOrdinal !== undefined) {
      let bucket = routesByOrdinal.get(route.mountOrdinal);
      if (bucket === undefined) {
        bucket = [];
        routesByOrdinal.set(route.mountOrdinal, bucket);
      }
      bucket.push(ri);
    }
  }

  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    const foldedPrefixes = specFoldedPrefixes[si] ?? (caseSensitive ? spec.prefixes : spec.prefixes.map((p) => p.toLowerCase()));
    const ordinals = specOrdinals[si]!;
    const patterns = new Set<string>();
    const routeIds = new Set<number>();
    const resolvedKeys = specResolvedKeys[si];

    if (resolvedKeys !== undefined) {
      for (const key of resolvedKeys) {
        assigned.add(key);
        patterns.add(key);
        const id = routeByKey.get(key)?.id;
        if (id !== undefined) routeIds.add(id);
      }
      if (routesByOrdinal !== undefined) {
        for (const ord of ordinals) {
          const bucket = routesByOrdinal.get(ord);
          if (bucket === undefined) continue;
          for (const ri of bucket) {
            const key = routeKeys[ri]!;
            if (assigned.has(key) || explicitlyClaimed.has(key) || !allSpecPatterns.has(key)) {
              continue;
            }
            assigned.add(key);
            patterns.add(key);
            const id = routes[ri]!.id;
            if (id !== undefined) routeIds.add(id);
          }
        }
      }
    } else if (routesByOrdinal !== undefined) {
      for (const ord of ordinals) {
        const bucket = routesByOrdinal.get(ord);
        if (bucket === undefined) continue;
        for (const ri of bucket) {
          const key = routeKeys[ri]!;
          if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
          assigned.add(key);
          patterns.add(key);
          const id = routes[ri]!.id;
          if (id !== undefined) routeIds.add(id);
        }
      }
    } else {
      const allowRootWildcard = spec.patterns === undefined;
      for (let ri = 0; ri < routes.length; ri++) {
        const key = routeKeys[ri]!;
        if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
        if (!matchesFoldedMountPrefix(routeFoldedPrefixes[ri], foldedPrefixes, allowRootWildcard)) {
          continue;
        }
        assigned.add(key);
        patterns.add(key);
        const id = routes[ri]!.id;
        if (id !== undefined) routeIds.add(id);
      }
    }

    assignments.push({ spec, patterns, routeIds });
  }

  return assignments;
}
