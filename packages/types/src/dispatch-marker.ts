export const DISPATCH_SETTLED_SYNC: unique symbol = Symbol.for('nextrush.dispatch.settledSync');

export interface DispatchMarkerCarrier {
  [DISPATCH_SETTLED_SYNC]?: boolean;
}

export const RESOLVED_PROMISE: Promise<void> = Promise.resolve();

