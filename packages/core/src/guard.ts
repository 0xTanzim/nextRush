import { isThenable } from '@nextrush/http-codec/thenable';
import {
  StageEffects,
  stampMiddlewareMeta,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next, StageEffectsMask } from '@nextrush/types';
import { ForbiddenError } from './errors';

export interface GuardOptions {
  readonly name?: string;
  readonly effects?: StageEffectsMask;
  readonly onDeny?: (ctx: Context) => Error;
}

export function createGuard(
  check: (ctx: Context) => boolean | undefined | Promise<boolean | undefined>,
  options?: GuardOptions
): Middleware {
  const onDeny = options?.onDeny;
  const deny = (ctx: Context): Error =>
    onDeny !== undefined ? onDeny(ctx) : new ForbiddenError('Forbidden');

  const mw: Middleware = (ctx: Context, next: Next): Promise<void> => {
    const result = check(ctx);
    if (isThenable(result)) {
      return Promise.resolve(result).then((allowed) => {
        if (allowed === false) throw deny(ctx);
        return next();
      });
    }
    if (result === false) throw deny(ctx);
    return next();
  };

  stampMiddlewareMeta(
    mw,
    { name: options?.name ?? 'guard', category: 'auth' },
    { configurable: true }
  );

  return tagStageEffects(
    mw,
    options?.effects ?? (StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ)
  );
}
