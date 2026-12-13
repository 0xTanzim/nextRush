import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  RESOLVED_PROMISE,
  TELEMETRY_CONTEXT_KEY,
  UNMATCHED_ROUTE_ID,
  type Context,
  type HttpMethod,
  type RouteHandler,
  type TelemetryObserver,
} from '@nextrush/types';
import { invokeRouteEntry, invokeRouteHandler, methodToId, type HandlerEntry } from './segment-trie';

export const MAX_DENSE_ROUTE_ID = 65534;

export interface RouteIdTable {
  nextId: number;
}

export function createRouteIdTable(): RouteIdTable {
  return { nextId: 2 };
}

export function allocRouteId(
  table: RouteIdTable | undefined,
  _method: HttpMethod,
  _pattern: string
): number {
  if (table === undefined) return UNMATCHED_ROUTE_ID;
  if (table.nextId > MAX_DENSE_ROUTE_ID) return DYNAMIC_OVERFLOW_ROUTE_ID;
  return table.nextId++;
}

export function resetRouteIdTable(table: RouteIdTable | undefined): void {
  if (table !== undefined) table.nextId = 2;
}

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const TELEMETRY_UNSAMPLE_MAP_KEY = Symbol.for('nr.telemetryUnsampledCarrierMap');

type FunctionalRouteDispatcher = (
  ctx: Context,
  entry: HandlerEntry,
  invokeEntry: (ctx: Context, entry: HandlerEntry, hasOuterNext: boolean) => Promise<void>,
  invokeHandler: (ctx: Context, handler: RouteHandler, markSync: boolean) => Promise<void>,
  hasOuterNext: boolean
) => Promise<void>;

interface CarrierRef {
  readonly observer?: TelemetryObserver;
  readonly token?: unknown;
  readonly dispatchRoute?: FunctionalRouteDispatcher;
}

export function notifyRouteMatched(
  ctx: Context,
  entry: HandlerEntry,
  method: HttpMethod
): FunctionalRouteDispatcher | undefined {
  if ((ctx as unknown as { _telActive?: boolean })._telActive === false) return undefined;
  const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
  const unsampledMap = (globalThis as Record<symbol, unknown>)[TELEMETRY_UNSAMPLE_MAP_KEY] as
    | WeakMap<object, unknown>
    | undefined;
  const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY] ?? unsampledMap?.get(ctx)) as
    | CarrierRef
    | undefined;
  if (carrier === undefined) return undefined;
  const observer = carrier.observer;
  if (observer?.onRouteMatched !== undefined) {
    observer.onRouteMatched(
      carrier.token ?? carrier,
      entry.routeId,
      entry.routePattern,
      methodToId(method)
    );
  }
  return carrier.dispatchRoute;
}

export function dispatchMatchedRoute(
  ctx: Context,
  entry: HandlerEntry,
  method: HttpMethod,
  hasOuterNext: boolean
): Promise<void> {
  if (ctx.status === 404 && (ctx as { _routeMiss404?: boolean })._routeMiss404 === true) {
    ctx.status = 200;
    (ctx as { _routeMiss404?: boolean })._routeMiss404 = false;
  }
  const dispatchRoute = notifyRouteMatched(ctx, entry, method);
  const prefix = entry.mountPrefix;
  if (prefix === undefined || prefix === '/') {
    return dispatchRoute !== undefined
      ? dispatchRoute(ctx, entry, invokeRouteEntry, invokeRouteHandler, hasOuterNext)
      : invokeRouteEntry(ctx, entry, hasOuterNext);
  }
  const outerPath = ctx.path;
  const foldedPrefix = prefix.toLowerCase();
  if (
    outerPath.length < foldedPrefix.length ||
    outerPath.slice(0, foldedPrefix.length).toLowerCase() !== foldedPrefix ||
    (outerPath.length > foldedPrefix.length && outerPath.charCodeAt(foldedPrefix.length) !== 0x2f)
  ) {
    return dispatchRoute !== undefined
      ? dispatchRoute(ctx, entry, invokeRouteEntry, invokeRouteHandler, hasOuterNext)
      : invokeRouteEntry(ctx, entry, hasOuterNext);
  }
  (ctx as { path: string }).path = outerPath.slice(foldedPrefix.length) || '/';
  let result: Promise<void>;
  try {
    result =
      dispatchRoute !== undefined
        ? dispatchRoute(ctx, entry, invokeRouteEntry, invokeRouteHandler, hasOuterNext)
        : invokeRouteEntry(ctx, entry, hasOuterNext);
  } catch (err) {
    (ctx as { path: string }).path = outerPath;
    throw err;
  }
  if (result === RESOLVED_PROMISE) {
    (ctx as { path: string }).path = outerPath;
    return result;
  }
  return result.then(
    () => {
      (ctx as { path: string }).path = outerPath;
    },
    (err: unknown) => {
      (ctx as { path: string }).path = outerPath;
      throw err;
    }
  );
}
