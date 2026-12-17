import type { StandardSchemaIssue, StandardSchemaV1 } from '@nextrush/types';
import { isThenable } from './thenable.js';

export interface FormattedStandardIssue {
  readonly path: string;
  readonly message: string;
}

export function formatStandardIssuePath(
  path: StandardSchemaIssue['path'],
  prefix?: string
): string {
  if (!path || path.length === 0) return prefix ?? '';
  let out = prefix ?? '';
  for (const segment of path) {
    const key = typeof segment === 'object' ? segment.key : segment;
    const rendered = String(key);
    if (typeof key === 'number') {
      out += `[${rendered}]`;
    } else if (out.length === 0) {
      out = rendered;
    } else {
      out += `.${rendered}`;
    }
  }
  return out;
}

export function formatStandardIssues(
  issues: readonly StandardSchemaIssue[],
  prefix?: string
): FormattedStandardIssue[] {
  const mapped = new Array<FormattedStandardIssue>(issues.length);
  for (let i = 0; i < issues.length; i++) {
    const issue = issues[i]!;
    mapped[i] = {
      path: formatStandardIssuePath(issue.path, prefix),
      message: issue.message,
    };
  }
  return mapped;
}

export function runStandardSchemaSyncOrAsync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    return Promise.resolve(result).then((resolved) =>
      resolved.issues ? onIssues(resolved.issues) : onSuccess(resolved.value)
    );
  }
  return result.issues ? onIssues(result.issues) : onSuccess(result.value);
}


