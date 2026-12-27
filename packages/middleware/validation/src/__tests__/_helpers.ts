import { ValidationError } from '@nextrush/errors';
import type { Context, Next } from '@nextrush/types';
import type { StandardSchemaResult, StandardSchemaV1 } from '@nextrush/types';

export function fake<T>(
  validateFn: (value: unknown) => StandardSchemaResult<T> | Promise<StandardSchemaResult<T>>
): StandardSchemaV1<unknown, T> {
  return { '~standard': { version: 1, vendor: 'test', validate: validateFn } };
}

export function mockCtx(
  init: {
    body?: unknown;
    query?: Record<string, unknown>;
    params?: Record<string, string>;
    headers?: Record<string, string | undefined>;
  } = {}
): Context {
  const headers = init.headers ?? {};
  return {
    body: init.body,
    readBody: async <T = unknown>() => init.body as T,
    query: init.query ?? {},
    params: init.params ?? {},
    state: {},
    get: (field: string) => headers[field.toLowerCase()],
  } as unknown as Context;
}

export function tracker(): { next: Next; called: () => boolean } {
  let count = 0;
  return {
    next: async () => {
      count++;
    },
    called: () => count > 0,
  };
}

export async function catchErr(promise: unknown): Promise<ValidationError> {
  try {
    await Promise.resolve(promise);
    throw new Error('expected the call to throw, but it resolved');
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    return err;
  }
}
