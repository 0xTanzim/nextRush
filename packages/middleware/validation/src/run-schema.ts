import { ValidationError } from '@nextrush/errors';
import { mapIssues } from './issues.js';
import type { InferOutput, StandardSchemaResult, StandardSchemaV1 } from '@nextrush/types';

function unwrapSchemaResult<T>(result: StandardSchemaResult<T>, pathPrefix: string): T {
  if (result.issues) {
    throw new ValidationError(mapIssues(result.issues, pathPrefix));
  }
  return result.value;
}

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

export async function runSchema<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  pathPrefix: string
): Promise<InferOutput<S>> {
  return runSchemaSyncOrAsync(schema, value, pathPrefix);
}
