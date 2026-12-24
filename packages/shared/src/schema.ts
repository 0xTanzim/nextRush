import type { StandardSchemaIssue, StandardSchemaV1 } from '@nextrush/types';
import { isThenable } from './thenable.js';

function readOwnOrProtoDataProperty(target: object, key: string): unknown {
  let cur: object | null = target;
  for (let depth = 0; cur !== null && depth < 16; depth++) {
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(cur, key);
    } catch {
      return undefined;
    }
    if (desc !== undefined) {
      if ('get' in desc && desc.get !== undefined) return undefined;
      return desc.value;
    }
    try {
      cur = Object.getPrototypeOf(cur) as object | null;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function isStandardSchema(value: unknown): value is StandardSchemaV1<unknown, unknown> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    return false;
  }
  // Zod v4 defines '~standard' as a lazy prototype getter that materializes the
  // descriptor on first read; invoke inside try/catch (including `in` for Proxy has traps)
  // while keeping 'validate' strictly descriptor-inspected so hostile validate getters never execute.
  let std: unknown;
  try {
    if (!('~standard' in value)) return false;
    std = (value as { '~standard'?: unknown })['~standard'];
  } catch {
    return false;
  }
  if (std === null || typeof std !== 'object') return false;
  const validate = readOwnOrProtoDataProperty(std, 'validate');
  return typeof validate === 'function';
}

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


