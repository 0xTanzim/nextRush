import { describeMissingClsPeerError } from './cls-peer-guard.js';

type ClsModuleExports = typeof import('@nextrush/cls');

let clsPkg: ClsModuleExports;

try {
  clsPkg = await import('@nextrush/cls');
} catch (err) {
  const guardedMessage = describeMissingClsPeerError(err);
  throw guardedMessage ? new Error(guardedMessage, { cause: err }) : err;
}

export const CLS_STORE = clsPkg.CLS_STORE;
export const ClsContextNotActiveError = clsPkg.ClsContextNotActiveError;
export const ClsError = clsPkg.ClsError;
export const ClsModule = clsPkg.ClsModule;
export const ClsUnsupportedRuntimeError = clsPkg.ClsUnsupportedRuntimeError;
export const clsMiddleware = clsPkg.clsMiddleware;
export const createClsDecorator = clsPkg.createClsDecorator;
export const createClsStore = clsPkg.createClsStore;

export type {
  AsyncStorageLike,
  ClsAccessor,
  ClsMiddleware,
  ClsMiddlewareFactory,
  ClsMiddlewareOptions,
  ClsModuleOptions,
  ClsStore,
  ClsView,
  CreateClsStoreOptions,
} from '@nextrush/cls';
