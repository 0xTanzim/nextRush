import { toError } from '@nextrush/errors/structured';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import type { BodyReaderCarrier, DeferredBodyReader } from '@nextrush/types';

import type { BodyParserContext } from './types.js';

type BodyReadFn = () => Promise<unknown>;

export function installLazyReader(ctx: BodyParserContext, read: BodyReadFn): void {
  const carrier = ctx as BodyParserContext & BodyReaderCarrier;
  if (carrier[BODY_READER] !== undefined) return;

  let promise: Promise<unknown> | undefined;
  let settled = false;
  let failure: Error | undefined;
  let failed = false;

  const reader: DeferredBodyReader = {
    read<T = unknown>(): Promise<T> {
      if (settled) return Promise.resolve(ctx.body) as Promise<T>;
      if (ctx.body !== undefined) {
        return Promise.resolve(ctx.body) as Promise<T>;
      }
      if (failed) return Promise.reject(failure ?? new Error('Body read failed'));
      if (promise !== undefined) return promise as Promise<T>;

      const pending = read().then(
        (result) => {
          settled = true;
          if (ctx.body === undefined) {
            ctx.body = result;
          }
          return result;
        },
        (err: unknown) => {
          failed = true;
          failure = toError(err);
          throw err;
        }
      );
      promise = pending;
      return pending as Promise<T>;
    },
  };

  (carrier as { [BODY_READER]?: DeferredBodyReader })[BODY_READER] = reader;
}

export function hasResolvedBody(ctx: BodyParserContext): boolean {
  if ((ctx as BodyParserContext & BodyReaderCarrier)[BODY_READER] !== undefined) return true;
  return ctx.body !== undefined;
}
