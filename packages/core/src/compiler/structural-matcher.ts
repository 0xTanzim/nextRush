import type {
  AllowedMethodsResult,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledRouteMatch,
  Context,
  HttpMethod,
} from '@nextrush/types';

export function hasUnsafeDotSeg(rawPath: string): boolean {
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i);
    if (code === 0x00 || code === 0x5c) return true;
    if (code === 37 && i + 2 < rawPath.length) {
      const h1 = rawPath.charCodeAt(i + 1) | 0x20;
      const h2 = rawPath.charCodeAt(i + 2);
      if ((h1 === 0x30 && h2 === 0x30) || (h1 === 0x63 && (h2 === 0x30 || h2 === 0x31))) return true;
    }
  }
  for (const seg of rawPath.split('/')) {
    if (seg === '.' || seg === '..') return true;
    if (seg.includes('%')) {
      try {
        const d = decodeURIComponent(seg);
        if (d === '.' || d === '..' || d.includes('\0') || d.includes('\\')) return true;
      } catch {
        continue;
      }
    }
  }
  return false;
}

function decodeVal(raw: string): string {
  if (!raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function deriveSegs(pattern: string): {
  segs: (string | null)[];
  names: (string | undefined)[];
  isWildcard: boolean;
} {
  const segs: (string | null)[] = [];
  const names: (string | undefined)[] = [];
  let isWildcard = false;
  let start = 0;
  for (let i = 0; i <= pattern.length; i++) {
    if (i !== pattern.length && pattern.charCodeAt(i) !== 47) continue;
    if (i > start) {
      const s = pattern.slice(start, i);
      if (s === '*') {
        segs.push(null);
        isWildcard = true;
      } else if (s.charCodeAt(0) === 58) {
        const paren = s.indexOf('(');
        segs.push(null);
        names.push(paren === -1 ? s.slice(1) : s.slice(1, paren));
      } else {
        segs.push(s);
      }
    }
    start = i + 1;
  }
  return { segs, names, isWildcard };
}

function matchRouteSegs(
  route: CompiledRouteIR,
  lookupSegs: readonly string[],
  valueSegs: readonly string[]
): { score: number; params: Record<string, string> } | null {
  let segs = route.staticSegments;
  let isWildcard = route.isWildcard;
  let derivedNames: (string | undefined)[] | null = null;
  if (segs.length === 0 && route.pattern !== '/' && route.pattern !== '') {
    const derived = deriveSegs(route.pattern);
    segs = derived.segs;
    derivedNames = derived.names;
    isWildcard = isWildcard || derived.isWildcard;
  }
  if (isWildcard) {
    if (lookupSegs.length < segs.length) return null;
  } else if (lookupSegs.length !== segs.length) {
    return null;
  }
  const params: Record<string, string> = Object.create(null) as Record<string, string>;
  let score = 0;
  let paramIdx = 0;
  for (let i = 0; i < segs.length; i++) {
    const lit = segs[i];
    if (lit === null || lit === undefined) {
      if (isWildcard && i === segs.length - 1) {
        params['*'] = decodeVal(valueSegs.slice(i).join('/'));
        return { score: score + 1, params };
      }
      const pName = route.params[paramIdx]?.name ?? derivedNames?.[paramIdx];
      paramIdx++;
      if (pName !== undefined) params[pName] = decodeVal(valueSegs[i]!);
      score += 10;
    } else {
      if (lookupSegs[i] !== lit.toLowerCase()) return null;
      score += 100;
    }
  }
  return { score, params };
}

export function createStructuralMatcher(routes: readonly CompiledRouteIR[]): CompiledMatcher {
  const prep = (rawPath: string) => {
    const q = rawPath.indexOf('?');
    const clean = q === -1 ? rawPath : rawPath.slice(0, q);
    if (hasUnsafeDotSeg(clean)) return null;
    const collapsed = clean.replace(/\/{2,}/g, '/') || '/';
    const trimmed = collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
    const lowered = trimmed.toLowerCase();
    return {
      lookupPath: lowered,
      lookupSegs: lowered === '/' ? [] : lowered.slice(1).split('/'),
      valueSegs: trimmed === '/' ? [] : trimmed.slice(1).split('/'),
    };
  };

  const resolve = (method: HttpMethod, rawPath: string) => {
    const p = prep(rawPath);
    if (p === null) return { rejected: true as const, lookupPath: rawPath, match: null };
    let best: CompiledRouteIR | undefined;
    let bestParams: Record<string, string> | undefined;
    let bestScore = -1;
    let bestRank = -1;
    for (const r of routes) {
      const mRank =
        r.method === method
          ? 3
          : method === 'HEAD' && r.method === 'GET'
            ? 2
            : (r.method as string) === 'ALL'
              ? 1
              : 0;
      if (mRank === 0) continue;
      const m = matchRouteSegs(r, p.lookupSegs, p.valueSegs);
      if (m !== null && (mRank > bestRank || (mRank === bestRank && m.score > bestScore))) {
        best = r;
        bestParams = m.params;
        bestScore = m.score;
        bestRank = mRank;
      }
    }
    return {
      rejected: false as const,
      lookupPath: p.lookupPath,
      match: best !== undefined && bestParams !== undefined ? { route: best, params: bestParams } : null,
    };
  };

  return {
    hasUnsafeStaticKey: true,
    matchRouteId(method: HttpMethod, cleanPath: string, ctx: Context): number {
      const res = resolve(method, cleanPath);
      if (res.rejected) return -2;
      if (ctx.originalPath !== cleanPath) (ctx as { originalPath: string }).originalPath = cleanPath;
      if (ctx.path !== res.lookupPath) (ctx as { path: string }).path = res.lookupPath;
      if (res.match === null) return -1;
      (ctx as { params: Record<string, string> }).params = res.match.params;
      return res.match.route.id >= 2 ? res.match.route.id : -3;
    },
    match(method: HttpMethod, rawPath: string): CompiledRouteMatch | null {
      const res = resolve(method, rawPath);
      return res.rejected ? null : res.match;
    },
    findAllowed(rawPath: string): AllowedMethodsResult {
      const p = prep(rawPath);
      if (p === null) return { allowed: [], allowHeader: '' };
      const allowed: HttpMethod[] = [];
      for (const r of routes) {
        if (matchRouteSegs(r, p.lookupSegs, p.valueSegs) !== null && !allowed.includes(r.method)) {
          allowed.push(r.method);
        }
      }
      return { allowed, allowHeader: allowed.join(', ') };
    },
  };
}
