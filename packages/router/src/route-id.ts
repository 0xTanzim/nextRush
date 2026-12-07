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
const CLASS_OBSERVED_KEY = Symbol.for('nr.classObserved');
const MIDDLEWARE_NAME_KEY = Symbol.for('nr.mwName');

interface CarrierRef {
  readonly observer?: TelemetryObserver;
  readonly token?: unknown;
}

export function notifyRouteMatched(
  ctx: Context,
  entry: HandlerEntry,
  method: HttpMethod
): void {
  const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
  const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as CarrierRef | undefined;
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

export function dispatchObservedFunctionalRoute(
  ctx: Context,
  entry: HandlerEntry,
  invokeDefault: () => Promise<void>
): Promise<void> {
  const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
  const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as CarrierRef | undefined;
  const observer = carrier?.observer;
  if (observer?.onStageStart === undefined) return invokeDefault();
  const token = carrier?.token;
  if ((token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx?.sampled !== true) {
    return invokeDefault();
  }
  if ((entry.handler as unknown as Partial<Record<symbol, boolean>>)[CLASS_OBSERVED_KEY] === true) {
    return invokeDefault();
  }
  const traceMeta = entry.metadata?.trace;
  if (traceMeta === false) return invokeDefault();

  const mws = entry.middleware;
  const handlerLabel =
    typeof traceMeta === 'string' && traceMeta.length > 0
      ? traceMeta
      : entry.handler.name || entry.routePattern;

  const runStage = (stage: 'middleware' | 'handler', name: string, fn: () => unknown): Promise<void> => {
    const st = observer.onStageStart?.(token, stage, name);
    try {
      const out = fn();
      if (out !== null && typeof out === 'object' && typeof (out as PromiseLike<void>).then === 'function') {
        return Promise.resolve(out as PromiseLike<void>).then(
          () => { observer.onStageEnd?.(token, st); },
          (err: unknown) => { observer.onStageEnd?.(token, st, err); throw err; }
        );
      }
      observer.onStageEnd?.(token, st);
      return Promise.resolve();
    } catch (err: unknown) {
      observer.onStageEnd?.(token, st, err);
      return Promise.reject(err);
    }
  };

  if (mws.length === 0) {
    return runStage('handler', handlerLabel, () => invokeDefault());
  }

  let idx = 0;
  const dispatchAt = (): Promise<void> => {
    if (idx >= mws.length) {
      return runStage('handler', handlerLabel, () => entry.handler(ctx));
    }
    const mw = mws[idx++]!;
    const customName = (mw as unknown as Partial<Record<symbol, string>>)[MIDDLEWARE_NAME_KEY];
    const mwName = customName || mw.name || `middleware#${String(idx - 1)}`;
    return runStage('middleware', mwName, () => mw(ctx, dispatchAt));
  };
  return dispatchAt();
}
