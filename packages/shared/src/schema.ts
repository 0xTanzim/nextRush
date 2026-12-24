import type {
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
} from '@nextrush/types';
import { readDataProperty, readDescriptorChain } from './metadata.js';
import { isThenable } from './thenable.js';

export interface ReadStandardSchemaOptions {
  readonly allowPrototypeGetter?: boolean;
  readonly maxDepth?: number;
}

export interface StandardSchemaSnapshot<Output = unknown> {
  readonly schema: StandardSchemaV1<unknown, Output>;
  readonly std: object;
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (
    value: unknown,
  ) => StandardSchemaResult<Output> | PromiseLike<StandardSchemaResult<Output>>;
  readonly jsonSchema: unknown;
}

export function readStandardSchema<Output = unknown>(
  value: unknown,
  options?: ReadStandardSchemaOptions,
): StandardSchemaSnapshot<Output> | undefined {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    return undefined;
  }
  const chain = readDescriptorChain(value, '~standard', options?.maxDepth);
  if (chain.status !== 'found') return undefined;

  let std: unknown;
  if (chain.isOwn) {
    if (!('value' in chain.descriptor)) return undefined;
    std = chain.descriptor.value;
  } else if ('value' in chain.descriptor) {
    std = chain.descriptor.value;
  } else if (
    options?.allowPrototypeGetter !== false &&
    typeof chain.descriptor.get === 'function'
  ) {
    // Allow non-own prototype getters so lazy class-prototype Standard Schema
    // implementations work while blocking hostile own getters.
    try {
      std = chain.descriptor.get.call(value);
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }

  if (std === null || typeof std !== 'object' || Array.isArray(std)) return undefined;
  const version = readDataProperty(std, 'version', options?.maxDepth);
  if (version !== 1) return undefined;
  const vendor = readDataProperty(std, 'vendor', options?.maxDepth);
  if (typeof vendor !== 'string' || vendor.trim().length === 0) return undefined;
  const validate = readDataProperty(std, 'validate', options?.maxDepth);
  if (typeof validate !== 'function') return undefined;
  const jsonSchema = readDataProperty(std, 'jsonSchema', options?.maxDepth);

  return {
    schema: value as StandardSchemaV1<unknown, Output>,
    std,
    version: 1,
    vendor,
    validate: validate as StandardSchemaSnapshot<Output>['validate'],
    jsonSchema,
  };
}

export function isStandardSchema(
  value: unknown,
  options?: ReadStandardSchemaOptions,
): value is StandardSchemaV1<unknown, unknown> {
  return readStandardSchema(value, options) !== undefined;
}

export interface FormattedStandardIssue {
  readonly path: string;
  readonly message: string;
}

export function formatStandardIssuePath(
  path: StandardSchemaIssue['path'],
  prefix?: string,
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
  prefix?: string,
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

const MALFORMED_RESULT_ISSUES: readonly StandardSchemaIssue[] = [
  { message: 'Schema validator returned a malformed result' },
];

function settleSchemaResult(
  result: unknown,
  onSuccess: (val: never) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown,
): unknown {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    return onIssues(MALFORMED_RESULT_ISSUES);
  }
  const issues = (result as { issues?: unknown }).issues;
  if (issues !== undefined) {
    return onIssues(Array.isArray(issues) ? (issues as readonly StandardSchemaIssue[]) : MALFORMED_RESULT_ISSUES);
  }
  return onSuccess((result as { value: never }).value);
}

export function runStandardSchemaSyncOrAsync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown,
): unknown {
  const snap = readStandardSchema<T>(schema);
  if (snap === undefined) {
    return onIssues(MALFORMED_RESULT_ISSUES);
  }
  const result = snap.validate.call(snap.std, value);
  if (isThenable(result)) {
    return Promise.resolve(result).then((resolved) =>
      settleSchemaResult(resolved, onSuccess, onIssues),
    );
  }
  return settleSchemaResult(result, onSuccess, onIssues);
}
