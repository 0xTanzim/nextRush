import { BODY_READER, type BodyReaderCarrier, type DeferredBodyReader } from '@nextrush/types';

import type { BodyParserContext } from './types.js';

export type BodyReadFn = () => Promise<unknown>;

export function installLazyReader(ctx: BodyParserContext, read: BodyReadFn): void {
  const carrier = ctx as BodyParserContext & BodyReaderCarrier;
  if (carrier[BODY_READER] !== undefined) return;

  let promise: Promise<unknown> | undefined;
  let settled = false;
  let value: unknown;
  let failure: unknown;
  let failed = false;

  const reader: DeferredBodyReader = {
    read<T = unknown>(): Promise<T> {
      if (ctx.body !== undefined) {
        return Promise.resolve(ctx.body) as Promise<T>;
      }
      if (settled) return Promise.resolve(value) as Promise<T>;
      if (failed) return Promise.reject(failure);
      if (promise !== undefined) return promise as Promise<T>;

      const pending = read().then(
        (result) => {
          settled = true;
          value = result;
          if (ctx.body === undefined) {
            ctx.body = result;
          }
          return result;
        },
        (err: unknown) => {
          failed = true;
          failure = err;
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
