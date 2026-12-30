import {
  clsMiddleware,
  createClsStore,
  type ClsMiddlewareOptions,
  type ClsStore,
  type CreateClsStoreOptions,
} from '@nextrush/cls';
import { InternalServerError } from '@nextrush/errors';
import { StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { tagAuthMiddleware } from './audit.js';
import { getAuth, normalizeAuthContext } from './context.js';
import { authRequiredError, authScopeDeniedError } from './errors.js';
import type { AuthContext, AuthenticatedAuthContext, TenantScope } from './types.js';

const AUTH_CLS_SLOT = 'auth' as const;

export interface AuthClsState extends Record<string, unknown> {
  auth?: AuthContext;
}

export interface AuthClsMiddlewareOptions extends ClsMiddlewareOptions<Context> {
  readonly name?: string;
}

export interface AuthClsStore {
  readonly store: ClsStore<AuthClsState>;
  run<R>(auth: AuthContext | undefined, fn: () => R): R;
  get(): AuthContext | undefined;
  getOrThrow(): AuthContext;
  require(): AuthenticatedAuthContext;
  getScope(): TenantScope | undefined;
  requireScope(): TenantScope;
  isActive(): boolean;
}

function clsNotActiveError(): InternalServerError {
  return new InternalServerError('Cannot read auth context outside an active CLS request scope', {
    code: 'AUTH_CLS_CONTEXT_NOT_ACTIVE',
    expose: false,
    fix: 'Mount authClsMiddleware(store) before routes/services that read CLS auth, or wrap execution in store.run(auth, fn).',
  });
}

export function createAuthClsStore(
  options?: Omit<CreateClsStoreOptions<AuthClsState>, 'keys'>
): AuthClsStore {
  const store = createClsStore<AuthClsState>({
    ...options,
    keys: [AUTH_CLS_SLOT],
  });

  const requireAuthenticated = (): AuthenticatedAuthContext => {
    if (!store.isActive()) {
      throw clsNotActiveError();
    }
    const auth = store.get(AUTH_CLS_SLOT);
    if (auth?.status !== 'authenticated') {
      throw authRequiredError('Authenticated context is required in CLS scope');
    }
    return auth;
  };

  return Object.freeze<AuthClsStore>({
    store,
    run<R>(auth: AuthContext | undefined, fn: () => R): R {
      const initial: Partial<AuthClsState> =
        auth !== undefined ? { auth: normalizeAuthContext(auth) } : {};
      return store.run(initial, fn);
    },
    get(): AuthContext | undefined {
      return store.get(AUTH_CLS_SLOT);
    },
    getOrThrow(): AuthContext {
      if (!store.isActive()) {
        throw clsNotActiveError();
      }
      const auth = store.get(AUTH_CLS_SLOT);
      if (auth === undefined) {
        throw authRequiredError('Auth context is not present in active CLS scope');
      }
      return auth;
    },
    require: requireAuthenticated,
    getScope(): TenantScope | undefined {
      const auth = store.get(AUTH_CLS_SLOT);
      return auth?.status === 'authenticated' ? auth.scope : undefined;
    },
    requireScope(): TenantScope {
      const auth = requireAuthenticated();
      if (auth.scope === undefined) {
        throw authScopeDeniedError('Authenticated context has no canonical tenant scope');
      }
      return auth.scope;
    },
    isActive(): boolean {
      return store.isActive();
    },
  });
}

export function authClsMiddleware(
  authCls: AuthClsStore,
  options?: AuthClsMiddlewareOptions
): Middleware {
  const raw = clsMiddleware.slotted<AuthClsState, Context>(
    authCls.store,
    (ctx, scope) => {
      const auth = getAuth(ctx);
      if (auth !== undefined) {
        scope.set(AUTH_CLS_SLOT, auth);
      }
    },
    options
  );

  const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> =>
    raw(ctx, next) as void | Promise<void>;

  return tagAuthMiddleware(mw, {
    name: options?.name ?? 'auth:cls',
    category: 'auth',
    kind: StageKind.ONION,
    effects: StageEffects.NONE,
  });
}
