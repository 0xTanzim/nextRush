import type { HttpMethod } from '@nextrush/types';
import { canonicalizePath } from '../canonicalize';
import { parseParamSegment, type ParamConstraintValidator } from '../param-constraints';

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
      const parsed = parseParamSegment(part, pattern);
      if (parsed.constraint !== undefined) {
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
    this.routes.push({ method, pattern, segments, order: this.order++ });
    if (method === 'GET' && !this.routes.some((r) => r.method === 'HEAD' && r.pattern === pattern)) {
      this.routes.push({ method: 'HEAD', pattern, segments, order: this.order++ });
    }
  }

  match(method: HttpMethod, rawPath: string): OracleMatch | null {
    const qIdx = rawPath.indexOf('?');
    const pathOnly = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
    const canonical = canonicalizePath(pathOnly, this.caseSensitive, this.strict);
    if (canonical.rejected) return null;

    const lookupPath =
      canonical.path.length > 1 && canonical.path.endsWith('/')
        ? canonical.path.slice(0, -1)
        : canonical.path;
    const valuePath =
      canonical.valuePath.length > 1 && canonical.valuePath.endsWith('/')
        ? canonical.valuePath.slice(0, -1)
        : canonical.valuePath;

    const lookupSegs = lookupPath === '/' ? [] : lookupPath.slice(1).split('/');
    const valueSegs = valuePath === '/' ? [] : valuePath.slice(1).split('/');

    const candidates: Array<{ route: OracleRoute; params: Record<string, string> }> = [];
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const params = this.tryMatchRoute(route, lookupSegs, valueSegs);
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
    valueSegs: readonly string[]
  ): Record<string, string> | null {
    const segs = route.segments;
    const hasWildcard = segs.length > 0 && segs[segs.length - 1]!.kind === 'wildcard';
    if (hasWildcard) {
      if (lookupSegs.length < segs.length) return null;
    } else if (lookupSegs.length !== segs.length) {
      return null;
    }

    const params: Record<string, string> = {};
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]!;
      if (seg.kind === 'wildcard') {
        params['*'] = decodeSegment(valueSegs.slice(i).join('/'), this.decode);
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
