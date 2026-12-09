import { AsyncLocalStorage } from 'node:async_hooks';
import { createClsRuntime } from './store.js';

const runtime = createClsRuntime(AsyncLocalStorage);

export const { isClsSupported, createClsStore, ClsModule } = runtime;

export { ClsError, ClsUnsupportedRuntimeError, ClsContextNotActiveError } from './errors.js';
export {
  CLS_STORE,
  clsMiddleware,
  createClsDecorator,
  type AsyncStorageLike,
  type ClsAccessor,
  type ClsMiddleware,
  type ClsMiddlewareFactory,
  type ClsMiddlewareOptions,
  type ClsModuleOptions,
  type ClsStore,
  type ClsView,
  type CreateClsStoreOptions,
} from './store.js';
