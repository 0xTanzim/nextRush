export declare const DISPATCH_SETTLED_SYNC: unique symbol;

export interface DispatchMarkerCarrier {
  [DISPATCH_SETTLED_SYNC]?: boolean;
}
