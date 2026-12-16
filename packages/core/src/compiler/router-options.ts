import { NextRushError } from '@nextrush/errors';
import {
  INSPECT_PROVIDER,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Router,
} from '@nextrush/types';

export interface RouterMatchingOptions {
  readonly prefix?: string;
  readonly caseSensitive?: boolean;
  readonly strict?: boolean;
  readonly decode?: boolean;
}

export function matchingOptionsOf(target: unknown): RouterMatchingOptions | undefined {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return undefined;
  }
  const provider = (target as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  if (typeof provider !== 'function') return undefined;
  const fragment = (provider as () => { data?: RouterMatchingOptions } | undefined).call(target);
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
      ) {
        return true;
      }
    }
  }
  for (const seg of rawPath.split('/')) {
    if (seg === '.' || seg === '..') return true;
    if (seg.includes('%')) {
      try {
        const d = decodeURIComponent(seg);
        if (d.includes('\0') || d.includes('\\')) return true;
        const firstSep = d.search(/[/\\]/);
        const first = firstSep === -1 ? d : d.slice(0, firstSep);
        if (first === '.' || first === '..') return true;
      } catch {
        continue;
      }
    }
  }
  return false;
}

export function assertCompiledRoutes(value: unknown, site: string): readonly CompiledRouteIR[] {
  if (!Array.isArray(value)) {
    throw new NextRushError(
      `Router supplied to ${site} returned an invalid compileRoutes() result (expected an array).`,
      {
        code: 'NR_CORE_UNCOMPILABLE_ROUTER',
        fix: 'Implement compileRoutes() to return an array of compiled routes, or use createRouter() from @nextrush/router.',
      }
    );
  }
  return value as readonly CompiledRouteIR[];
}

export function assertCompiledMatcher(value: unknown, site: string): CompiledMatcher {
  const matcher = value as { match?: unknown; findAllowed?: unknown } | null | undefined;
  if (
    matcher === null ||
    matcher === undefined ||
    typeof matcher !== 'object' ||
    typeof matcher.match !== 'function' ||
    typeof matcher.findAllowed !== 'function'
  ) {
    throw new NextRushError(
      `Router supplied to ${site} returned an invalid compileMatcher() result (expected an object with match() and findAllowed()).`,
      {
        code: 'NR_CORE_UNCOMPILABLE_ROUTER',
        fix: 'Implement compileMatcher() to return a compiled matcher with match() and findAllowed(), or use createRouter() from @nextrush/router.',
      }
    );
  }
  return value as CompiledMatcher;
}

export function assertCompilableRouter(router: unknown, site: string): asserts router is Router {
  const candidate = router as { compileRoutes?: unknown; compileMatcher?: unknown } | null | undefined;
  const missing: string[] = [];
  if (candidate === null || candidate === undefined || typeof candidate !== 'object') {
    missing.push('compileRoutes()', 'compileMatcher()');
  } else {
    if (typeof candidate.compileRoutes !== 'function') missing.push('compileRoutes()');
    if (typeof candidate.compileMatcher !== 'function') missing.push('compileMatcher()');
  }
  if (missing.length > 0) {
    throw new NextRushError(
      `Router supplied to ${site} does not implement required compile contract (${missing.join(', ')}).`,
      {
        code: 'NR_CORE_UNCOMPILABLE_ROUTER',
        fix: `Use createRouter() from @nextrush/router or implement ${missing.join(' and ')} on the router passed to ${site}.`,
      }
    );
  }
}
