import {
  clsMiddleware,
  createClsStore,
  type AsyncStorageLike,
  type ClsMiddlewareOptions,
  type ClsStore,
} from '@nextrush/cls';
import { MIDDLEWARE_NAME_KEY, StageEffects, StageKind, tagStage, tagStageEffects } from '@nextrush/stage-meta';
import type { Context, Middleware, Next, Tenant } from '@nextrush/types';
import { adoptTenant, getTenant, requireTenant } from './context.js';
import { clsInactiveError, configError } from './errors.js';
import type { StateCarrier } from './types.js';

interface Slots extends Record<string, unknown> {
  carrier?: StateCarrier;
  override?: Tenant<unknown>;
}

export interface TenantClsStore<TData = Record<string, unknown>> {
  run<R>(tenant: Tenant<TData>, fn: () => R): R;
  get(): Tenant<TData> | undefined;
  require(): Tenant<TData>;
}

export interface TenantClsStoreOptions {
  readonly storage?: AsyncStorageLike | AsyncStorageLike<unknown> | null;
}

const STORES = new WeakMap<object, ClsStore<Slots>>();

export function createTenantClsStore<TData = Record<string, unknown>>(
  options?: TenantClsStoreOptions
): TenantClsStore<TData> {
  const store = createClsStore<Slots>({ ...options, keys: ['carrier', 'override'] });
  const readOverride = (): Tenant<TData> | undefined => store.get('override') as Tenant<TData> | undefined;
  const facade: TenantClsStore<TData> = Object.freeze({
    run<R>(tenant: Tenant<TData>, fn: () => R): R {
      return store.run({ override: adoptTenant<unknown>(tenant) }, fn);
    },
    get(): Tenant<TData> | undefined {
      const override = readOverride();
      if (override !== undefined) return override;
      const carrier = store.get('carrier');
      return carrier === undefined ? undefined : getTenant<TData>(carrier);
    },
    require(): Tenant<TData> {
      const override = readOverride();
      if (override !== undefined) return override;
      const carrier = store.get('carrier');
      if (carrier === undefined) throw clsInactiveError();
      return requireTenant<TData>(carrier);
    },
  });
  STORES.set(facade, store);
  return facade;
}

export function tenantClsMiddleware<TData>(
  tenantCls: TenantClsStore<TData>,
  options?: ClsMiddlewareOptions<Context>
): Middleware {
  const store = STORES.get(tenantCls);
  if (store === undefined) {
    throw configError('tenantClsMiddleware() requires a store from createTenantClsStore().');
  }
  const scoped = clsMiddleware.slotted<Slots, Context>(
    store,
    (ctx, scope) => {
      scope.set('carrier', ctx);
    },
    options
  );
  const mw: Middleware = (ctx: Context, next: Next) => scoped(ctx, next) as void | Promise<void>;
  tagStage(mw, StageKind.ONION);
  tagStageEffects(mw, StageEffects.PARSES_IDENTITY);
  Object.defineProperty(mw, MIDDLEWARE_NAME_KEY, { value: 'tenancy:cls', configurable: true });
  return mw;
}
