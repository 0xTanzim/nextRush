import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  type KnowledgeState,
  type Middleware,
  type MiddlewareIdentity,
} from '@nextrush/types';
import type { Routable } from './application-types';
import type { MiddlewareMeta } from './middleware-trace';

export interface ApplicationMountRecord {
  readonly prefix: string;
  readonly router: Routable;
  readonly state: KnowledgeState;
  readonly seq?: number;
  readonly baked?: boolean;
}

export interface ApplicationLedgerSnapshot {
  readonly middleware: readonly MiddlewareIdentity[];
  readonly mounts: readonly ApplicationMountRecord[];
}

export function recordAppMiddleware(list: MiddlewareIdentity[], fn: Middleware, seq?: number): void {
  const m = (fn as unknown as Partial<Record<typeof MIDDLEWARE_META, MiddlewareMeta>>)[
    MIDDLEWARE_META
  ];
  list.push(
    m?.name
      ? {
          name: m.name,
          ...(m.category ? { category: m.category } : {}),
          scope: 'global',
          state: 'declared',
          ...(m.origin ? { origin: m.origin } : {}),
          ...(seq !== undefined ? { seq } : {}),
        }
      : { name: 'custom/unknown', scope: 'custom', state: 'unknown', ...(seq !== undefined ? { seq } : {}) }
  );
}

export function recordAppMount(
  list: ApplicationMountRecord[],
  prefix: string,
  router: Routable,
  opts?: { readonly seq?: number; readonly baked?: boolean }
): void {
  const declared =
    typeof router === 'object' &&
    typeof (router as unknown as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER] === 'function';
  list.push({
    prefix,
    router,
    state: declared ? 'declared' : 'unknown',
    ...(opts?.seq !== undefined ? { seq: opts.seq } : {}),
    ...(opts?.baked !== undefined ? { baked: opts.baked } : {}),
  });
}
