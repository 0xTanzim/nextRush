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

export function notifyRouteMatched(
  ctx: Context,
  entry: HandlerEntry,
  method: HttpMethod
): void {
  const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
  const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as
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
