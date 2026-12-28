import { NextRushError } from '@nextrush/errors';
import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { CompiledMatcher, CompiledRouteIR, Router } from '@nextrush/types';
import { hasDotSegment as hasUnsafeDotSeg } from '@nextrush/http-codec/text';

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
  const direct = (target as { readonly matchingOptions?: RouterMatchingOptions | null }).matchingOptions;
  if (direct !== null && direct !== undefined && typeof direct === 'object') {
    return direct;
  }
  const provider = (target as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  if (typeof provider !== 'function') return undefined;
  const fragment = (provider as () => { data?: RouterMatchingOptions } | undefined).call(target);
  return fragment?.data;
}

export { hasUnsafeDotSeg };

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
