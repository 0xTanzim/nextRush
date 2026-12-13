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

export function isNativeRouteEligible(route: CompiledRouteIR): boolean {
  return !(
    route.autoHead ||
    route.isWildcard ||
    route.params.length > 0 ||
    (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0 ||
    route.stages.length !== 1 ||
    route.pattern.includes('..') ||
    route.pattern.includes('%') ||
    route.pattern.includes('//')
  );
}

export function createNativeRouteHandler(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions
): NativeRouteHandlerFn {
  return (req: Request, server?: unknown): Response | Promise<Response> => {
    const ctx = options.makeContext(req, server) as NativeContext;
    try {
      const res = route.handler(ctx, () => RESOLVED_PROMISE) as unknown;
      if (res === undefined || res === RESOLVED_PROMISE) {
        return ctx.getResponse();
      }
      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return Promise.resolve(res as PromiseLike<unknown>)
          .then((val) => {
            if (!ctx.responded && val !== undefined) {
              const settled = settleHandlerReturn(ctx, val);
              if (settled !== undefined) return settled.then(() => ctx.getResponse());
            }
            return ctx.getResponse();
          })
          .then(undefined, (err: unknown) => options.onError(err, ctx));
      }
      if (!ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) return settled.then(() => ctx.getResponse());
      }
      return ctx.getResponse();
    } catch (err) {
      return options.onError(err, ctx);
    }
  };
}

export function buildNativeRouteTable(
  compiled: CompiledApp,
  options: NativeRouteTableOptions
): Record<string, Record<string, NativeRouteHandlerFn>> | undefined {
  const routesTable = Object.create(null) as Record<string, Record<string, NativeRouteHandlerFn>>;
  let loweredCount = 0;
  for (const route of compiled.ir.routes) {
    if (!isNativeRouteEligible(route)) continue;
    (routesTable[route.pattern] ??= Object.create(null) as Record<string, NativeRouteHandlerFn>)[
      route.method
    ] = createNativeRouteHandler(route, options);
    loweredCount++;
  }
  return loweredCount > 0 ? routesTable : undefined;
}
