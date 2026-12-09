import { BODY_READER, type BodyReaderCarrier, type DeferredBodyReader } from '@nextrush/types';

import { Errors } from './errors.js';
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
  // Bumped on ctx.body write so an in-flight read cannot overwrite a newer value.
  let generation = 0;

  const reader: DeferredBodyReader = {
    read<T = unknown>(): Promise<T> {
      if (settled) return Promise.resolve(value) as Promise<T>;
      if (failed) return Promise.reject(failure);
      if (promise !== undefined) return promise as Promise<T>;

      const start = generation;
      const pending = read().then(
        (result) => {
          if (generation === start) {
            settled = true;
            value = result;
          }
          return result;
        },
        (err: unknown) => {
          if (generation === start) {
            failed = true;
            failure = err;
          }
          throw err;
        }
      );
      promise = pending;
      return pending as Promise<T>;
    },
  };

  (carrier as { [BODY_READER]?: DeferredBodyReader })[BODY_READER] = reader;

  Object.defineProperty(ctx, 'body', {
    configurable: true,
    enumerable: true,
    get(): unknown {
      if (settled) return value;
      if (failed) throw failure;
      throw Errors.bodyNotRead();
    },
    set(next: unknown): void {
      generation += 1;
      settled = true;
      value = next;
      failed = false;
      failure = undefined;
      promise = undefined;
    },
  });
}

export function hasResolvedBody(ctx: BodyParserContext): boolean {
  if ((ctx as BodyParserContext & BodyReaderCarrier)[BODY_READER] !== undefined) return true;
  return ctx.body !== undefined;
}
