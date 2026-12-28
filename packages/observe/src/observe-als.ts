import { createLazyAls } from '@nextrush/http-codec/als';
import type { ObserveHandle } from './observe-handle';

const observeAls = createLazyAls<ObserveHandle>();

export function getActiveObserveHandle(): ObserveHandle | undefined {
  return observeAls.getStore();
}

export function runWithObserveHandle<R>(handle: ObserveHandle, fn: () => R): R {
  return observeAls.run(handle, fn);
}
