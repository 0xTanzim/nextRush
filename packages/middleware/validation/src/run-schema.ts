import { ValidationError } from '@nextrush/errors';
import { mapIssues } from './issues.js';
import { isThenable, type InferOutput, type StandardSchemaResult, type StandardSchemaV1 } from '@nextrush/types';

function unwrapSchemaResult<T>(result: StandardSchemaResult<T>, pathPrefix: string): T {
  if (result.issues) {
    throw new ValidationError(mapIssues(result.issues, pathPrefix));
  }
  return result.value;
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
