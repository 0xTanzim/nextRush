export const DISPATCH_SETTLED_SYNC: unique symbol = Symbol.for('nextrush.dispatch.settledSync');

export interface DispatchMarkerCarrier {
  [DISPATCH_SETTLED_SYNC]?: boolean;
}

export const RESOLVED_PROMISE: Promise<void> = Promise.resolve();

export const ROUTER_DIRECT_DISPATCH: unique symbol = Symbol.for('nextrush.directRouterDispatch');

export const TRY_SKIP_UNCOMPRESSED: unique symbol = Symbol.for('nr.skipZ');

export const SKIP_ON_BODYLESS: unique symbol = Symbol.for('nextrush.skipOnBodyless');

