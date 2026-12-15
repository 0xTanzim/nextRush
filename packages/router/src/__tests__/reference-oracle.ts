import type { HttpMethod } from '@nextrush/types';

type ParamConstraintValidator = (value: string) => boolean;

function oracleInt(value: string): boolean {
  return value.length >= 1 && value.length <= 20 && /^[0-9]+$/.test(value);
}

function oracleUuid(value: string): boolean {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value);
}

function oracleSlug(value: string): boolean {
  return /^[a-z0-9-]+$/.test(value);
}

function oracleAlpha(value: string): boolean {
  return /^[A-Za-z]+$/.test(value);
}

function oracleAlnum(value: string): boolean {
  return /^[A-Za-z0-9]+$/.test(value);
}

function oracleValidatorFor(constraint: string): ParamConstraintValidator {
  switch (constraint) {
    case 'int':
      return oracleInt;
    case 'uuid':
      return oracleUuid;
    case 'slug':
      return oracleSlug;
    case 'alpha':
      return oracleAlpha;
    case 'alnum':
      return oracleAlnum;
    default: {
      const allowed = new Set(constraint.split('|'));
      return (value: string) => allowed.has(value);
    }
  }
}

function parseOracleParam(part: string): { name: string; validator?: ParamConstraintValidator } {
  const lt = part.indexOf('<');
  if (lt === -1) return { name: part.slice(1) };
  const name = part.slice(1, lt);
  const raw = part.endsWith('>') ? part.slice(lt + 1, -1) : part.slice(lt + 1);
  return { name, validator: oracleValidatorFor(raw) };
}

function oracleCanonicalize(
  path: string,
  caseSensitive: boolean,
  strict: boolean
): { path: string; valuePath: string; rejected: boolean } {
  const collapsed = path.replace(/\/{2,}/g, '/');
  const stripped = !strict && collapsed.length > 1 && collapsed.endsWith('/')
    ? collapsed.slice(0, -1)
    : collapsed;
  const segments = stripped === '/' ? [] : stripped.slice(1).split('/');
  for (const seg of segments) {
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      decoded = seg;
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('\0') || decoded.includes('\\')) {
      return { path: stripped, valuePath: stripped, rejected: true };
    }
  }
  return {
    path: caseSensitive ? stripped : stripped.toLowerCase(),
    valuePath: stripped,
    rejected: false,
  };
}

interface OracleSegment {
  readonly kind: 'static' | 'constrained' | 'param' | 'wildcard';
  readonly literal?: string;
  readonly paramName?: string;
  readonly validator?: ParamConstraintValidator;
}

interface OracleRoute {
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly segments: readonly OracleSegment[];
  readonly order: number;
  readonly autoHead: boolean;
}

export interface OracleMatch {
  readonly pattern: string;
  readonly params: Record<string, string>;
}

function decodeSegment(raw: string, decode: boolean): string {
  if (!decode || !raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseOracleSegments(pattern: string, caseSensitive: boolean): OracleSegment[] {
  const trimmed = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  if (trimmed === '') return [];
  const parts = trimmed.split('/');
  const out: OracleSegment[] = [];
  for (const part of parts) {
    if (part.startsWith(':')) {
      const parsed = parseOracleParam(part);
      if (parsed.validator !== undefined) {
        out.push({
          kind: 'constrained',
          paramName: parsed.name,
          validator: parsed.validator,
        });
      } else {
        out.push({ kind: 'param', paramName: parsed.name });
      }
    } else if (part === '*') {
      out.push({ kind: 'wildcard' });
      break;
    } else {
      out.push({
        kind: 'static',
        literal: caseSensitive ? part : part.toLowerCase(),
      });
    }
  }
  return out;
}

function segmentKindRank(kind: OracleSegment['kind']): number {
  switch (kind) {
    case 'static':
      return 0;
    case 'constrained':
      return 1;
    case 'param':
      return 2;
    case 'wildcard':
      return 3;
  }
}

function compareOracleRoutes(a: OracleRoute, b: OracleRoute): number {
  const minLen = Math.min(a.segments.length, b.segments.length);
  for (let i = 0; i < minLen; i++) {
    const ra = segmentKindRank(a.segments[i]!.kind);
    const rb = segmentKindRank(b.segments[i]!.kind);
    if (ra !== rb) return ra - rb;
  }
  if (a.segments.length !== b.segments.length) {
    const aWild = a.segments[a.segments.length - 1]?.kind === 'wildcard';
    const bWild = b.segments[b.segments.length - 1]?.kind === 'wildcard';
    if (aWild && !bWild) return 1;
    if (!aWild && bWild) return -1;
  }
  return a.order - b.order;
}

export class ReferenceRouterOracle {
  private readonly routes: OracleRoute[] = [];
  private readonly caseSensitive: boolean;
  private readonly strict: boolean;
  private readonly decode: boolean;
  private order = 0;

  constructor(opts: { caseSensitive?: boolean; strict?: boolean; decode?: boolean } = {}) {
    this.caseSensitive = opts.caseSensitive ?? false;
    this.strict = opts.strict ?? false;
    this.decode = opts.decode ?? true;
  }

  add(method: HttpMethod, rawPattern: string): void {
    let pattern = rawPattern.replace(/\/+/g, '/');
    if (!this.strict && pattern.length > 1 && pattern.endsWith('/')) {
      pattern = pattern.slice(0, -1);
    }
    if (!pattern.startsWith('/')) pattern = '/' + pattern;
    const segments = parseOracleSegments(pattern, this.caseSensitive);
    if (method === 'HEAD') {
      const autoIdx = this.routes.findIndex((r) => r.method === 'HEAD' && r.pattern === pattern && r.autoHead);
      if (autoIdx !== -1) this.routes.splice(autoIdx, 1);
    }
    this.routes.push({ method, pattern, segments, order: this.order++, autoHead: false });
    if (method === 'GET' && !this.routes.some((r) => r.method === 'HEAD' && r.pattern === pattern)) {
      this.routes.push({ method: 'HEAD', pattern, segments, order: this.order++, autoHead: true });
    }
  }

  routesSnapshot(): Array<{ method: HttpMethod; pattern: string }> {
    return this.routes.map((r) => ({ method: r.method, pattern: r.pattern }));
  }

  match(method: HttpMethod, rawPath: string): OracleMatch | null {
    const qIdx = rawPath.indexOf('?');
    const pathOnly = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
    const canonical = oracleCanonicalize(pathOnly, this.caseSensitive, this.strict);
    if (canonical.rejected) return null;

    const lookupPath = canonical.path;
    const valuePath = canonical.valuePath;

    const lookupSegs = lookupPath === '/' ? [] : lookupPath.slice(1).split('/');
    const valueSegs = valuePath === '/' ? [] : valuePath.slice(1).split('/');
    const rawWildcardSegs =
      canonical.valuePath === '/' ? [] : canonical.valuePath.slice(1).split('/');

    const candidates: Array<{ route: OracleRoute; params: Record<string, string> }> = [];
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const params = this.tryMatchRoute(route, lookupSegs, valueSegs, rawWildcardSegs);
      if (params !== null) {
        candidates.push({ route, params });
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => compareOracleRoutes(a.route, b.route));
    const winner = candidates[0]!;
    return { pattern: winner.route.pattern, params: winner.params };
  }

  private tryMatchRoute(
    route: OracleRoute,
    lookupSegs: readonly string[],
    valueSegs: readonly string[],
    rawWildcardSegs: readonly string[]
  ): Record<string, string> | null {
    const segs = route.segments;
    const hasWildcard = segs.length > 0 && segs[segs.length - 1]!.kind === 'wildcard';
    const requestTrailing =
      lookupSegs.length > 0 && lookupSegs[lookupSegs.length - 1] === '';
    const patternTrailing = route.pattern.length > 1 && route.pattern.endsWith('/');
    if (hasWildcard) {
      const effectiveLength = requestTrailing ? lookupSegs.length - 1 : lookupSegs.length;
      if (effectiveLength < segs.length) return null;
    } else {
      if (this.strict && requestTrailing !== patternTrailing) return null;
      if (lookupSegs.length !== segs.length) return null;
    }

    const params: Record<string, string> = {};
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]!;
      if (seg.kind === 'wildcard') {
        params['*'] = decodeSegment(rawWildcardSegs.slice(i).join('/'), this.decode);
        return params;
      }
      const lookupVal = lookupSegs[i]!;
      const rawVal = valueSegs[i]!;
      if (seg.kind === 'static') {
        if (lookupVal !== seg.literal) return null;
      } else if (seg.kind === 'constrained') {
        const decoded = decodeSegment(rawVal, this.decode);
        if (seg.validator !== undefined && !seg.validator(decoded)) return null;
        params[seg.paramName!] = decoded;
      } else {
        params[seg.paramName!] = decodeSegment(rawVal, this.decode);
      }
    }
    return params;
  }
}
