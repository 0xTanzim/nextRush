import {
  RESOLVED_PROMISE,
  RouteCaps,
  settleHandlerReturn,
  type CompiledApp,
  type CompiledRouteIR,
  type Context,
} from '@nextrush/types';

type NativeContext = Context & { getResponse(): Response };

export type NativeRouteHandlerFn = (
  req: Request,
  server?: unknown
) => Response | Promise<Response>;

export interface NativeRouteTableOptions {
  makeContext(req: Request, server: unknown): Context;
  onError(err: unknown, ctx: Context): Promise<Response>;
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

export function isNativeRouteEligible(route: CompiledRouteIR): boolean {
  return !(
    route.autoHead ||
    route.isWildcard ||
    route.params.length > 0 ||
    (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0 ||
    route.stages.length !== 1 ||
    route.pattern.includes('..') ||
    route.pattern.includes('%') ||
    route.pattern.includes('//') ||
    route.pattern !== route.pattern.toLowerCase() ||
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

export function createNativeRouteHandler(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions
): NativeRouteHandlerFn {
  return (req: Request, server?: unknown): Response | Promise<Response> => {
    const ctx = options.makeContext(req, server) as NativeContext;
    let outerPath: string | undefined;
    const onError = (err: unknown): Promise<Response> => {
      if (outerPath !== undefined) {
        (ctx as { path: string }).path = outerPath;
      }
      return options.onError(err, ctx);
    };
    const mountPrefix = route.mountPrefix;
    if (mountPrefix !== undefined && mountPrefix !== '/') {
      outerPath = stripMountPrefix(ctx, mountPrefix);
    }
    const finish = (res: Response | Promise<Response>): Response | Promise<Response> => {
      if (outerPath === undefined) return res;
      const restore = (): void => {
        (ctx as { path: string }).path = outerPath;
      };
      if (res instanceof Promise) {
        return res.then(
          (value) => {
            restore();
            return value;
          },
          (err: unknown) => {
            restore();
            throw err;
          }
        );
      }
      restore();
      return res;
    };
    try {
      const res = route.handler(ctx, () => RESOLVED_PROMISE) as unknown;
      if (res === undefined || res === RESOLVED_PROMISE) {
        return finish(ctx.getResponse());
      }
      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return finish(
          Promise.resolve(res as PromiseLike<unknown>)
            .then((val) => {
              if (!ctx.responded && val !== undefined) {
                const settled = settleHandlerReturn(ctx, val);
                if (settled !== undefined) return settled.then(() => ctx.getResponse());
              }
              return ctx.getResponse();
            })
            .then(undefined, onError)
        );
      }
      if (!ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          return finish(settled.then(() => ctx.getResponse()).then(undefined, onError));
        }
      }
      return finish(ctx.getResponse());
    } catch (err) {
      if (outerPath !== undefined) {
        (ctx as { path: string }).path = outerPath;
      }
      return onError(err);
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
    if (route.method === 'GET' && explicitHeadPatterns.has(route.pattern)) continue;
    (routesTable[route.pattern] ??= Object.create(null) as Record<string, NativeRouteHandlerFn>)[
      route.method
    ] = createNativeRouteHandler(route, options);
    loweredCount++;
  }
  return loweredCount > 0 ? routesTable : undefined;
}
