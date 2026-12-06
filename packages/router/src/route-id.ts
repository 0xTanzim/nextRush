import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  TELEMETRY_CONTEXT_KEY,
  UNMATCHED_ROUTE_ID,
  type Context,
  type HttpMethod,
  type TelemetryObserver,
} from '@nextrush/types';
import { methodToId, type HandlerEntry } from './segment-trie';

export const MAX_DENSE_ROUTE_ID = 65534;

export interface RouteDescriptor {
  readonly id: number;
  readonly method: HttpMethod;
  readonly pattern: string;
}

export interface RouteIdTable {
  nextId: number;
  readonly entries: RouteDescriptor[];
}

export function createRouteIdTable(): RouteIdTable {
  return {
    nextId: 2,
    entries: [],
  };
}

export function allocRouteId(
  table: RouteIdTable | undefined,
  method: HttpMethod,
  pattern: string
): number {
  if (table === undefined) {
    return UNMATCHED_ROUTE_ID;
  }
  if (table.nextId > MAX_DENSE_ROUTE_ID) {
    return DYNAMIC_OVERFLOW_ROUTE_ID;
  }
  const id = table.nextId++;
  table.entries.push({ id, method, pattern });
  return id;
}

export function resetRouteIdTable(table: RouteIdTable | undefined): void {
  if (table === undefined) return;
  table.nextId = 2;
  table.entries.length = 0;
}

export function notifyRouteMatched(
  ctx: Context,
  entry: HandlerEntry,
  method: HttpMethod
): void {
  const carrier = (ctx as unknown as Partial<Record<symbol, unknown>>)[TELEMETRY_CONTEXT_KEY] as
    | { readonly observer?: TelemetryObserver; readonly token?: unknown }
    | undefined;
  if (carrier === undefined) return;
  const observer = carrier.observer;
  if (observer?.onRouteMatched !== undefined) {
    observer.onRouteMatched(
      carrier.token ?? carrier,
      entry.routeId,
      entry.routePattern,
      methodToId(method)
    );
  }
}
