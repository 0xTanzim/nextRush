/**
 * @nextrush/validation - Schema Runner
 *
 * The single place that touches the Standard Schema contract. Every entry
 * point (the `validate` middleware, and any future integration) delegates here
 * so validation behaviour is defined exactly once.
 */

import { ValidationError } from '@nextrush/errors';
import { mapIssues } from './issues.js';
import type { InferOutput, StandardSchemaResult, StandardSchemaV1 } from '@nextrush/types';

function unwrapSchemaResult<T>(result: StandardSchemaResult<T>, pathPrefix: string): T {
  if (result.issues) {
    throw new ValidationError(mapIssues(result.issues, pathPrefix));
  }
  return result.value;
}

/**
 * Validate `value` against a Standard Schema, avoiding a Promise wrapper when the
 * schema completes synchronously.
 * @internal
 */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

export function runSchemaSyncOrAsync<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  pathPrefix: string
): InferOutput<S> | Promise<InferOutput<S>> {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    return Promise.resolve(result).then(
      (resolved) => unwrapSchemaResult(resolved, pathPrefix) as InferOutput<S>
    );
  }
  return unwrapSchemaResult(result, pathPrefix) as InferOutput<S>;
}

/**
 * Validate `value` against a Standard Schema and return the coerced output.
 *
 * @param schema - Any schema implementing Standard Schema (Zod, Valibot, ...).
 * @param value - The value to validate (e.g. `ctx.body`).
 * @param pathPrefix - Target name used to prefix issue paths (`'body'` | `'query'` | `'params'`).
 * @returns The schema's validated, coerced output.
 * @throws {ValidationError} Aggregating every issue the schema reported.
 */
export async function runSchema<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  pathPrefix: string
): Promise<InferOutput<S>> {
  return runSchemaSyncOrAsync(schema, value, pathPrefix);
}
