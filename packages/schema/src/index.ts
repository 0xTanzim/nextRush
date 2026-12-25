import type {
  InferInput,
  InferOutput,
  StandardJSONSchemaConverter,
  StandardJSONSchemaOptions,
  StandardJSONSchemaProps,
  StandardJSONSchemaV1,
  StandardSchemaIssue,
  StandardSchemaPathSegment,
  StandardSchemaProps,
  StandardSchemaResult,
  StandardSchemaV1,
} from '@nextrush/types';
import { readDataProperty, readDescriptorChain } from '@nextrush/http-codec/metadata';
import { isThenable } from '@nextrush/http-codec/thenable';

export type {
  InferInput,
  InferOutput,
  StandardJSONSchemaConverter,
  StandardJSONSchemaOptions,
  StandardJSONSchemaProps,
  StandardJSONSchemaV1,
  StandardSchemaIssue,
  StandardSchemaPathSegment,
  StandardSchemaProps,
  StandardSchemaResult,
  StandardSchemaV1,
};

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
    value: unknown
  ) => StandardSchemaResult<Output> | PromiseLike<StandardSchemaResult<Output>>;
  readonly jsonSchema: unknown;
}

export function readStandardSchema<Output = unknown>(
  value: unknown,
  options?: ReadStandardSchemaOptions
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
  options?: ReadStandardSchemaOptions
): value is StandardSchemaV1<unknown, unknown> {
  return readStandardSchema(value, options) !== undefined;
}

function freezeJsonSchemaValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? undefined : value;
  }
  const existing = seen.get(value);
  if (existing !== undefined) return existing;
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length);
    seen.set(value, out);
    for (let i = 0; i < value.length; i++) {
      out[i] = freezeJsonSchemaValue(value[i], seen);
    }
    return Object.freeze(out);
  }
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc === undefined || desc.get !== undefined) continue;
    if ((key === 'input' || key === 'output') && typeof desc.value === 'function') {
      const boundConverter = Object.freeze(
        (desc.value as (...args: unknown[]) => unknown).bind(value)
      );
      out[key] = boundConverter;
      continue;
    }
    const cloned = freezeJsonSchemaValue(desc.value, seen);
    if (cloned !== undefined) out[key] = cloned;
  }
  return Object.freeze(out);
}

export function freezeStandardSchemaWrapper<Output = unknown>(
  value: unknown,
  options?: ReadStandardSchemaOptions
): StandardSchemaV1<unknown, Output> | undefined {
  const snap = readStandardSchema<Output>(value, options);
  if (snap === undefined) return undefined;
  // Bind and freeze validate so mutating either the source schema or the snapshot
  // wrapper cannot swap or attach properties to the validator reference.
  const boundValidate = Object.freeze(snap.validate.bind(snap.std));
  const frozenStd: Record<string, unknown> = {
    version: snap.version,
    vendor: snap.vendor,
    validate: boundValidate,
  };
  if (snap.jsonSchema !== undefined) {
    const clonedJson = freezeJsonSchemaValue(snap.jsonSchema, new WeakMap<object, unknown>());
    if (clonedJson !== undefined) frozenStd.jsonSchema = clonedJson;
  }
  Object.freeze(frozenStd);
  const wrapper: Record<string, unknown> = { '~standard': frozenStd };
  return Object.freeze(wrapper) as unknown as StandardSchemaV1<unknown, Output>;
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

const MALFORMED_RESULT_ISSUES: readonly StandardSchemaIssue[] = [
  { message: 'Schema validator returned a malformed result' },
];

function settleSchemaResult(
  result: unknown,
  onSuccess: (val: never) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    return onIssues(MALFORMED_RESULT_ISSUES);
  }
  const issues = (result as { issues?: unknown }).issues;
  if (issues !== undefined) {
    return onIssues(
      Array.isArray(issues) ? (issues as readonly StandardSchemaIssue[]) : MALFORMED_RESULT_ISSUES
    );
  }
  return onSuccess((result as { value: never }).value);
}

export function runStandardSchemaSyncOrAsync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  const snap = readStandardSchema<T>(schema);
  if (snap === undefined) {
    return onIssues(MALFORMED_RESULT_ISSUES);
  }
  const result = snap.validate.call(snap.std, value);
  if (isThenable(result)) {
    return Promise.resolve(result).then((resolved) =>
      settleSchemaResult(resolved, onSuccess, onIssues)
    );
  }
  return settleSchemaResult(result, onSuccess, onIssues);
}
