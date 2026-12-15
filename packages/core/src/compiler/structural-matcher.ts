import { NextRushError } from '@nextrush/errors';
import {
  INSPECT_PROVIDER,
  type AllowedMethodsResult,
  type CompiledMatcher,
  type CompiledRouteIR,
  type CompiledRouteMatch,
  type Context,
  type HttpMethod,
  type ParamConstraintIR,
} from '@nextrush/types';

export interface StructuralMatcherOptions {
  readonly prefix?: string;
  readonly caseSensitive?: boolean;
  readonly strict?: boolean;
  readonly decode?: boolean;
}

export function matchingOptionsOf(target: unknown): StructuralMatcherOptions | undefined {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return undefined;
  }
  const provider = (target as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  if (typeof provider !== 'function') return undefined;
  const fragment = (provider as () => { data?: StructuralMatcherOptions } | undefined).call(target);
  return fragment?.data;
}

export function hasUnsafeDotSeg(rawPath: string): boolean {
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i);
    if (code === 0x00 || code === 0x5c) return true;
    if (code === 37 && i + 2 < rawPath.length) {
      const h1 = rawPath.charCodeAt(i + 1) | 0x20;
      const h2 = rawPath.charCodeAt(i + 2) | 0x20;
      if (
        (h1 === 0x30 && h2 === 0x30) ||
        (h1 === 0x63 && (h2 === 0x30 || h2 === 0x31)) ||
        (h1 === 0x35 && h2 === 0x63)
      )
        return true;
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

function decodeVal(raw: string, decode: boolean): string {
  if (!decode || !raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const CONSTRAINT_PATTERNS: Record<Exclude<ParamConstraintIR['kind'], 'enum'>, RegExp> = {
  int: /^\d{1,20}$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  slug: /^[a-z0-9-]+$/,
  alpha: /^[a-zA-Z]+$/,
  alnum: /^[a-zA-Z0-9]+$/,
};

const PAREN_KIND: Record<string, Exclude<ParamConstraintIR['kind'], 'enum'>> = {
  '\\d+': 'int',
  '[0-9]+': 'int',
  '[a-zA-Z]+': 'alpha',
  '[a-zA-Z0-9]+': 'alnum',
};

function matchesConstraint(c: ParamConstraintIR, v: string): boolean {
  if (c.kind === 'enum') return Array.isArray(c.values) && c.values.includes(v);
  return CONSTRAINT_PATTERNS[c.kind].test(v);
}

const PARAM_NAME_RE = /^(?:[$_]|\p{ID_Start})(?:[$_]|\p{ID_Continue}|\u200c|\u200d)*$/u;

function aliasForms(lit: string): { decoded: string | undefined; encoded: string | undefined } {
  for (let i = 0; i < lit.length; i++) {
    if (lit.charCodeAt(i) > 0x7f) {
      try {
        return { decoded: undefined, encoded: encodeURI(lit) };
      } catch {
        return { decoded: undefined, encoded: undefined };
      }
    }
  }
  return { decoded: lit.includes('%') ? decodeVal(lit, true) : undefined, encoded: undefined };
}

function invalidConstraint(seg: string): never {
  throw new NextRushError(`Unsupported route parameter constraint in "${seg}"`, {
    code: 'NR_RTR_INVALID_CONSTRAINT',
    status: 400,
  });
}

function deriveSegs(pattern: string): {
  segs: (string | null)[];
  names: string[];
  constraints: (ParamConstraintIR | undefined)[];
  isWildcard: boolean;
} {
  const segs: (string | null)[] = [];
  const names: string[] = [];
  const constraints: (ParamConstraintIR | undefined)[] = [];
  let isWildcard = false;
  for (const s of pattern.split('/')) {
    if (!s) continue;
    if (s === '*') {
      segs.push(null);
      isWildcard = true;
    } else if (s.startsWith(':')) {
      segs.push(null);
      const lt = s.indexOf('<');
      const p = s.indexOf('(');
      const nameEnd = lt !== -1 && s.endsWith('>') ? lt : p !== -1 && s.endsWith(')') ? p : s.length;
      const paramName = s.slice(1, nameEnd);
      if (!PARAM_NAME_RE.test(paramName)) invalidConstraint(s);
      if (lt !== -1 && s.endsWith('>')) {
        names.push(paramName);
        const raw = s.slice(lt + 1, -1).trim();
        if (raw in CONSTRAINT_PATTERNS) {
          constraints.push({ kind: raw as Exclude<ParamConstraintIR['kind'], 'enum'>, raw });
        } else if (raw.includes('|')) {
          constraints.push({ kind: 'enum', raw, values: raw.split('|') });
        } else {
          invalidConstraint(s);
        }
      } else if (p !== -1 && s.endsWith(')')) {
        names.push(paramName);
        const kind = PAREN_KIND[s.slice(p + 1, -1)];
        if (kind === undefined) invalidConstraint(s);
        constraints.push({ kind, raw: kind });
      } else {
        names.push(paramName);
        constraints.push(undefined);
      }
    } else {
      segs.push(s);
    }
  }
  return { segs, names, constraints, isWildcard };
}

interface RoutePrecedence {
  readonly ranks: readonly number[];
  readonly routeId: number;
  readonly wildcard: boolean;
}

interface ResolvedRouteSegs {
  readonly segs: readonly (string | null)[];
  readonly dNames: (string | undefined)[] | undefined;
  readonly dCons: (ParamConstraintIR | undefined)[] | undefined;
  readonly isWildcard: boolean;
}

function resolveRouteSegs(route: CompiledRouteIR): ResolvedRouteSegs {
  if (route.staticSegments.length === 0 && route.pattern !== '/' && route.pattern !== '') {
    const derived = deriveSegs(route.pattern);
    return {
      segs: derived.segs,
      dNames: derived.names,
      dCons: derived.constraints,
      isWildcard: route.isWildcard || derived.isWildcard,
    };
  }
  return {
    segs: route.staticSegments,
    dNames: undefined,
    dCons: undefined,
    isWildcard: route.isWildcard,
  };
}

function buildRoutePrecedence(route: CompiledRouteIR): RoutePrecedence {
  const { segs, dCons, isWildcard } = resolveRouteSegs(route);
  const ranks: number[] = [];
  let pIdx = 0;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i] != null) {
      ranks.push(0);
    } else if (isWildcard && i === segs.length - 1) {
      ranks.push(3);
    } else {
      const constraint = route.params[pIdx]?.constraint ?? dCons?.[pIdx];
      pIdx++;
      ranks.push(constraint !== undefined ? 1 : 2);
    }
  }
  return { ranks, routeId: route.id, wildcard: isWildcard };
}

function comparePrecedence(a: RoutePrecedence, b: RoutePrecedence): number {
  const len = Math.min(a.ranks.length, b.ranks.length);
  for (let i = 0; i < len; i++) {
    if (a.ranks[i] !== b.ranks[i]) return a.ranks[i]! - b.ranks[i]!;
  }
  if (a.ranks.length !== b.ranks.length) {
    if (a.wildcard && !b.wildcard) return 1;
    if (b.wildcard && !a.wildcard) return -1;
  }
  return a.routeId - b.routeId;
}

function matchRouteSegs(
  route: CompiledRouteIR,
  valueSegs: readonly string[],
  caseSensitive: boolean,
  strict: boolean,
  decode: boolean,
  pathTrailingSlash: boolean,
  aliases: readonly ({ decoded: string | undefined; encoded: string | undefined } | null)[] | undefined
): Record<string, string> | null {
  const { segs, dNames, dCons, isWildcard } = resolveRouteSegs(route);
  if (strict && route.pattern !== '/' && !isWildcard && pathTrailingSlash !== route.pattern.endsWith('/')) {
    return null;
  }
  if (isWildcard ? valueSegs.length < segs.length : valueSegs.length !== segs.length) return null;
  const params: Record<string, string> = Object.create(null) as Record<string, string>;
  let pIdx = 0;
  for (let i = 0; i < segs.length; i++) {
    const lit = segs[i];
    if (lit == null) {
      if (isWildcard && i === segs.length - 1) {
        params['*'] = decodeVal(valueSegs.slice(i).join('/'), decode);
        return params;
      }
      const desc = route.params[pIdx];
      const pName = desc?.name ?? dNames?.[pIdx];
      const constraint = desc?.constraint ?? dCons?.[pIdx];
      pIdx++;
      const val = decodeVal(valueSegs[i] ?? '', decode);
      if (constraint !== undefined && !matchesConstraint(constraint, val)) return null;
      if (pName !== undefined) params[pName] = val;
    } else {
      const seg = valueSegs[i] ?? '';
      const exact = caseSensitive ? seg === lit : seg.toLowerCase() === lit.toLowerCase();
      if (!exact) {
        if (!seg.includes('%') && !lit.includes('%')) return null;
        const eq = (a: string, b: string): boolean => (caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());
        const forms = aliases?.[i] ?? aliasForms(lit);
        const dl = forms.decoded;
        const enc = forms.encoded;
        const decodedHit =
          dl !== undefined &&
          dl !== lit &&
          dl !== '.' &&
          dl !== '..' &&
          !dl.includes('/') &&
          !dl.includes('\\') &&
          eq(seg, dl);
        const encodedHit =
          enc !== undefined &&
          (eq(seg, enc) ||
            (caseSensitive && seg === enc.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())));
        if (!decodedHit && !encodedHit) return null;
      }
    }
  }
  return params;
}

export function createStructuralMatcher(
  routes: readonly CompiledRouteIR[],
  options?: StructuralMatcherOptions
): CompiledMatcher {
  const caseSensitive = options?.caseSensitive === true;
  const strict = options?.strict === true;
  const decode = options?.decode !== false;
  const litAliasByRoute = routes.map((r) => r.staticSegments.map((l) => (l == null ? null : aliasForms(l))));
  const precedenceByRoute: (RoutePrecedence | undefined)[] = new Array(routes.length);

  const prep = (rawPath: string) => {
    const q = rawPath.indexOf('?');
    const clean = q === -1 ? rawPath : rawPath.slice(0, q);
    if (hasUnsafeDotSeg(clean)) return null;
    const collapsed = clean.replace(/\/{2,}/g, '/') || '/';
    const trimmed =
      !strict && collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
    const trailingSlash = trimmed.length > 1 && trimmed.endsWith('/');
    const stripped = trailingSlash ? trimmed.slice(0, -1) : trimmed;
    const valueSegs = stripped === '/' ? [] : stripped.slice(1).split('/');
    return {
      lookupPath: caseSensitive ? trimmed : trimmed.toLowerCase(),
      trailingSlash,
      valueSegs,
    };
  };

  const pickBest = (
    method: HttpMethod,
    valueSegs: readonly string[],
    trailingSlash: boolean
  ): CompiledRouteMatch | null => {
    let best: CompiledRouteIR | undefined;
    let bestParams: Record<string, string> | undefined;
    let bestPrec: RoutePrecedence | undefined;
    let bestRank = -1;
    for (let idx = 0; idx < routes.length; idx++) {
      const r = routes[idx]!;
      const mRank =
        r.method === method
          ? 3
          : method === 'HEAD' && r.method === 'GET'
            ? 2
            : (r.method as string) === 'ALL'
              ? 1
              : 0;
      if (mRank === 0) continue;
      const params = matchRouteSegs(
        r,
        valueSegs,
        caseSensitive,
        strict,
        decode,
        trailingSlash,
        r.staticSegments.length > 0 ? litAliasByRoute[idx] : undefined
      );
      if (params === null) continue;
      const prec = precedenceByRoute[idx] ?? (precedenceByRoute[idx] = buildRoutePrecedence(r));
      if (mRank > bestRank || (mRank === bestRank && (bestPrec === undefined || comparePrecedence(prec, bestPrec) < 0))) {
        best = r;
        bestParams = params;
        bestPrec = prec;
        bestRank = mRank;
      }
    }
    return best !== undefined && bestParams !== undefined ? { route: best, params: bestParams } : null;
  };

  return {
    hasUnsafeStaticKey: true,
    matchRouteId(method: HttpMethod, cleanPath: string, ctx: Context): number {
      const p = prep(cleanPath);
      if (p === null) return -2;
      if (ctx.originalPath !== cleanPath) (ctx as { originalPath: string }).originalPath = cleanPath;
      if (ctx.path !== p.lookupPath) (ctx as { path: string }).path = p.lookupPath;
      const hit = pickBest(method, p.valueSegs, p.trailingSlash);
      if (hit === null) return -1;
      (ctx as { params: Record<string, string> }).params = hit.params;
      return hit.route.id >= 2 ? hit.route.id : -3;
    },
    match(method: HttpMethod, rawPath: string): CompiledRouteMatch | null {
      const p = prep(rawPath);
      return p === null ? null : pickBest(method, p.valueSegs, p.trailingSlash);
    },
    findAllowed(rawPath: string): AllowedMethodsResult {
      const p = prep(rawPath);
      if (p === null) return { allowed: [], allowHeader: '' };
      const allowed: HttpMethod[] = [];
      let acceptQuery: readonly string[] | undefined;
      let bestQueryPrec: RoutePrecedence | undefined;
      for (let idx = 0; idx < routes.length; idx++) {
        const r = routes[idx]!;
        const params = matchRouteSegs(
          r,
          p.valueSegs,
          caseSensitive,
          strict,
          decode,
          p.trailingSlash,
          r.staticSegments.length > 0 ? litAliasByRoute[idx] : undefined
        );
        if (params === null) continue;
        if (!allowed.includes(r.method)) {
          allowed.push(r.method);
        }
        if (r.method === 'QUERY') {
          const candidate = r.acceptQuery ?? r.metadata?.acceptQuery;
          const prec = precedenceByRoute[idx] ?? (precedenceByRoute[idx] = buildRoutePrecedence(r));
          if (
            candidate !== undefined &&
            (bestQueryPrec === undefined || comparePrecedence(prec, bestQueryPrec) < 0)
          ) {
            bestQueryPrec = prec;
            acceptQuery = candidate;
          }
        }
      }
      const getIndex = allowed.indexOf('GET');
      if (getIndex !== -1 && !allowed.includes('HEAD')) {
        allowed.splice(getIndex + 1, 0, 'HEAD');
      }
      return {
        allowed,
        allowHeader: allowed.join(', '),
        ...(acceptQuery !== undefined ? { acceptQuery } : {}),
      };
    },
  };
}
