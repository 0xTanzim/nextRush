import {
  RESOLVED_PROMISE,
  settleHandlerReturn,
  type CompiledApp,
  type CompiledRouteIR,
  type Context,
  type RouteParams,
} from '@nextrush/types';

type NativeContext = Context & {
  getResponse(): Response;
  _commitStaticNotFound?: () => void;
};

export type NativeRouteHandlerFn = (
  req: Request,
  server?: unknown
) => Response | Promise<Response>;

export interface NativeRouteTableOptions {
  makeContext(req: Request, server: unknown): Context;
  onError(err: unknown, ctx: Context): Promise<Response>;
  fallbackFetch?: NativeRouteHandlerFn;
}

const NATIVE_ROUTE_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
]);

const NOOP_NEXT_PROMISE = (): Promise<void> => RESOLVED_PROMISE;

function hasUppercaseOrNonAsciiStatic(pattern: string): boolean {
  let inParam = false;
  for (let i = 0; i < pattern.length; i++) {
    const code = pattern.charCodeAt(i);
    if (code > 0x7f) return true;
    if (code === 0x2f) {
      inParam = false;
    } else if (code === 0x3a) {
      inParam = true;
    } else if (!inParam && code >= 0x41 && code <= 0x5a) {
      return true;
    }
  }
  return false;
}

function hasConstrainedParams(route: CompiledRouteIR): boolean {
  for (const param of route.params) {
    if (param.constraint !== undefined) return true;
  }
  return false;
}

export function isNativeRouteEligible(route: CompiledRouteIR): boolean {
  return !(
    route.autoHead ||
    route.isWildcard ||
    route.stages.length < 1 ||
    hasConstrainedParams(route) ||
    route.pattern.includes('..') ||
    route.pattern.includes('%') ||
    route.pattern.includes('//') ||
    hasUppercaseOrNonAsciiStatic(route.pattern) ||
    !NATIVE_ROUTE_METHODS.has(route.method)
  );
}

function stripMountPrefix(ctx: Context, prefix: string): string | undefined {
  const path = ctx.path;
  const foldedPrefix = prefix.toLowerCase();
  if (
    path.length < foldedPrefix.length ||
    path.slice(0, foldedPrefix.length).toLowerCase() !== foldedPrefix ||
    (path.length > foldedPrefix.length && path.charCodeAt(foldedPrefix.length) !== 0x2f)
  ) {
    return undefined;
  }
  if (ctx.originalPath === path) {
    (ctx as { originalPath: string }).originalPath = path;
  }
  (ctx as { path: string }).path = path.slice(foldedPrefix.length) || '/';
  return path;
}

function finalizeNativeResponse(ctx: NativeContext): Response {
  if (!ctx.responded && ctx.status === 404) {
    if (ctx._commitStaticNotFound !== undefined) {
      ctx._commitStaticNotFound();
    } else {
      ctx.json({ error: 'Not Found' });
    }
  }
  return ctx.getResponse();
}

function finishNativeAsync(
  res: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  usesExecuteRoute: boolean
): Promise<Response> {
  return Promise.resolve(res as PromiseLike<unknown>).then(
    (val) => {
      if (!usesExecuteRoute && !ctx.responded && val !== undefined) {
        const settled = settleHandlerReturn(ctx, val);
        if (settled !== undefined) {
          return settled.then(() => {
            if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
            return finalizeNativeResponse(ctx);
          });
        }
      }
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return finalizeNativeResponse(ctx);
    },
    (err: unknown) => {
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return options.onError(err, ctx);
    }
  );
}

export function createNativeRouteHandler(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions,
  compiled?: CompiledApp
): NativeRouteHandlerFn {
  const hasParams = route.params.length > 0;
  const mountPrefix = route.mountPrefix;
  const hasMount = mountPrefix !== undefined && mountPrefix !== '/';
  const usesExecuteRoute = route.stages.length > 1 && compiled !== undefined;
  const fallbackFetch = options.fallbackFetch;

  return (req: Request, server?: unknown): Response | Promise<Response> => {
    if (hasParams && fallbackFetch !== undefined) {
      const url = req.url;
      if (url.includes('%') || url.includes('..')) {
        return fallbackFetch(req, server);
      }
    }

    const ctx = options.makeContext(req, server) as NativeContext;
    if (hasParams) {
      const rawParams = (req as Request & { params?: RouteParams }).params;
      if (rawParams !== undefined) ctx.params = rawParams;
    }

    let outerPath: string | undefined;
    if (hasMount) {
      outerPath = stripMountPrefix(ctx, mountPrefix);
    }

    try {
      const res = usesExecuteRoute
        ? compiled.executeRoute(route, ctx)
        : (route.handler(ctx, NOOP_NEXT_PROMISE) as unknown);

      if (res === undefined || res === RESOLVED_PROMISE) {
        if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        return finalizeNativeResponse(ctx);
      }

      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return finishNativeAsync(res, ctx, outerPath, options, usesExecuteRoute);
      }

      if (!usesExecuteRoute && !ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          return finishNativeAsync(settled, ctx, outerPath, options, true);
        }
      }

      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return finalizeNativeResponse(ctx);
    } catch (err) {
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return options.onError(err, ctx);
    }
  };
}

export function buildNativeRouteTable(
  compiled: CompiledApp,
  options: NativeRouteTableOptions
): Record<string, Record<string, NativeRouteHandlerFn>> | undefined {
  const explicitHeadPatterns = new Set<string>();
  for (const route of compiled.ir.routes) {
    if (route.method === 'HEAD' && !route.autoHead) explicitHeadPatterns.add(route.pattern);
  }
  const routesTable = Object.create(null) as Record<string, Record<string, NativeRouteHandlerFn>>;
  let loweredCount = 0;
  for (const route of compiled.ir.routes) {
    if (!isNativeRouteEligible(route)) continue;
    if (route.params.length > 0 && options.fallbackFetch === undefined) continue;
    if (route.method === 'GET' && explicitHeadPatterns.has(route.pattern)) continue;
    (routesTable[route.pattern] ??= Object.create(null) as Record<string, NativeRouteHandlerFn>)[
      route.method
    ] = createNativeRouteHandler(route, options, compiled);
    loweredCount++;
  }
  return loweredCount > 0 ? routesTable : undefined;
}
