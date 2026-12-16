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
  maxIndex = Number.POSITIVE_INFINITY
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
        if (spec.ordinals.length > 0) {
          ordinalCursor = Math.max(ordinalCursor, ...spec.ordinals) + 1;
        }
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

  const specResolvedKeys = new Array<string[] | undefined>(specs.length);
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    if (spec.patterns !== undefined) {
      const ordinals = specOrdinals[si]!;
      const foldedPrefixes = spec.prefixes.map((p) => p.toLowerCase());
      const resolved: string[] = [];
      for (const key of spec.patterns) {
        if (lastClaimSpecIndex.get(key) !== si) continue;
        const route = routeByKey.get(key);
        if (route === undefined || !matchesFoldedMountPrefix(route.mountPrefix?.toLowerCase(), foldedPrefixes)) {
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

  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    const foldedPrefixes = spec.prefixes.map((p) => p.toLowerCase());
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
      if (hasOrdinals) {
        for (const route of routes) {
          const key = `${route.method} ${route.pattern}`;
          if (assigned.has(key) || explicitlyClaimed.has(key) || !allSpecPatterns.has(key)) {
            continue;
          }
          if (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal)) continue;
          assigned.add(key);
          patterns.add(key);
          if (route.id !== undefined) routeIds.add(route.id);
        }
      }
    } else {
      const allowRootWildcard = spec.patterns === undefined;
      for (const route of routes) {
        const key = `${route.method} ${route.pattern}`;
        if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
        if (hasOrdinals) {
          if (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal)) continue;
        } else {
          if (
            !matchesFoldedMountPrefix(
              route.mountPrefix?.toLowerCase(),
              foldedPrefixes,
              allowRootWildcard
            )
          ) {
            continue;
          }
        }
        assigned.add(key);
        patterns.add(key);
        if (route.id !== undefined) routeIds.add(route.id);
      }
    }

    assignments.push({ spec, patterns, routeIds });
  }

  return assignments;
}
