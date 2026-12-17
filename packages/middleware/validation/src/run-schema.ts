import { ValidationError } from '@nextrush/errors';
import { mapIssues } from './issues.js';
import type { InferOutput, StandardSchemaV1 } from '@nextrush/types';
import { runStandardSchemaSyncOrAsync } from '@nextrush/shared/schema';

export function runSchemaSyncOrAsync<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  pathPrefix: string
): InferOutput<S> | Promise<InferOutput<S>> {
  return runStandardSchemaSyncOrAsync(
    schema,
    value,
    (resolved) => resolved as InferOutput<S>,
    (issues) => {
      throw new ValidationError(mapIssues(issues, pathPrefix));
    }
  ) as InferOutput<S> | Promise<InferOutput<S>>;
}

export async function runSchema<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  pathPrefix: string
): Promise<InferOutput<S>> {
  return runSchemaSyncOrAsync(schema, value, pathPrefix);
}
