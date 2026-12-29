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

const freeze = Object.freeze;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
const bindFreeze = (fn: (...args: never[]) => unknown, ctx: unknown) => freeze(fn.bind(ctx));

export function readStandardSchema<Output = unknown>(
  value: unknown,
  options?: ReadStandardSchemaOptions
): StandardSchemaSnapshot<Output> | undefined {
  if (!isObj(value) && typeof value !== 'function') return undefined;
  const maxDepth = options?.maxDepth;
  const chain = readDescriptorChain(value, '~standard', maxDepth);
  if (chain.status !== 'found') return undefined;

  const { descriptor } = chain;
  let std: unknown;
  if ('value' in descriptor) {
    std = descriptor.value;
  } else if (
    !chain.isOwn &&
    options?.allowPrototypeGetter !== false &&
    typeof descriptor.get === 'function'
  ) {
    // Allow non-own prototype getters so lazy class-prototype Standard Schema
    // implementations work while blocking hostile own getters.
    try {
      std = descriptor.get.call(value);
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }

  if (!isObj(std) || Array.isArray(std)) return undefined;
  if (readDataProperty(std, 'version', maxDepth) !== 1) return undefined;
  const vendor = readDataProperty(std, 'vendor', maxDepth);
  if (typeof vendor !== 'string' || !vendor.trim()) return undefined;
  const validate = readDataProperty(std, 'validate', maxDepth);
  if (typeof validate !== 'function') return undefined;

  return {
    schema: value as unknown as StandardSchemaV1<unknown, Output>,
    std,
    version: 1,
    vendor,
    validate: validate as StandardSchemaSnapshot<Output>['validate'],
    jsonSchema: readDataProperty(std, 'jsonSchema', maxDepth),
  };
}

export function isStandardSchema(
  value: unknown,
  options?: ReadStandardSchemaOptions
): value is StandardSchemaV1<unknown, unknown> {
  return readStandardSchema(value, options) !== undefined;
}

function freezeJsonSchemaValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (!isObj(value)) return typeof value === 'function' ? undefined : value;
  const existing = seen.get(value);
  if (existing !== undefined) return existing;
  const isArr = Array.isArray(value);
  const out: unknown[] | Record<string, unknown> = isArr ? [] : {};
  seen.set(value, out);
  if (isArr) {
    for (let i = 0; i < value.length; i++) {
      (out as unknown[])[i] = freezeJsonSchemaValue(value[i], seen);
    }
  } else {
    const target = out as Record<string, unknown>;
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (desc === undefined || !('value' in desc)) continue;
      const prop: unknown = desc.value;
      const cloned =
        (key === 'input' || key === 'output') && typeof prop === 'function'
          ? bindFreeze(prop as (...args: never[]) => unknown, value)
          : freezeJsonSchemaValue(prop, seen);
      if (cloned !== undefined) target[key] = cloned;
    }
  }
  return freeze(out);
}

export function freezeStandardSchemaWrapper<Output = unknown>(
  value: unknown,
  options?: ReadStandardSchemaOptions
): StandardSchemaV1<unknown, Output> | undefined {
  const snap = readStandardSchema<Output>(value, options);
  if (snap === undefined) return undefined;
  // Bind and freeze validate so mutating either the source schema or the snapshot
  // wrapper cannot swap or attach properties to the validator reference.
  const frozenStd: Record<string, unknown> = {
    version: 1,
    vendor: snap.vendor,
    validate: bindFreeze(snap.validate, snap.std),
  };
  if (snap.jsonSchema !== undefined) {
    const clonedJson = freezeJsonSchemaValue(snap.jsonSchema, new WeakMap<object, unknown>());
    if (clonedJson !== undefined) frozenStd.jsonSchema = clonedJson;
  }
  return freeze({ '~standard': freeze(frozenStd) }) as unknown as StandardSchemaV1<unknown, Output>;
}

export interface FormattedStandardIssue {
  readonly path: string;
  readonly message: string;
}

export function formatStandardIssuePath(
  path: StandardSchemaIssue['path'],
  prefix?: string
): string {
  let out = prefix ?? '';
  if (!path) return out;
  for (const segment of path) {
    const key = typeof segment === 'object' ? segment.key : segment;
    out += typeof key === 'number' ? `[${String(key)}]` : out ? `.${String(key)}` : String(key);
  }
  return out;
}

export function formatStandardIssues(
  issues: readonly StandardSchemaIssue[],
  prefix?: string
): FormattedStandardIssue[] {
  return issues.map((issue) => ({
    path: formatStandardIssuePath(issue.path, prefix),
    message: issue.message,
  }));
}

const MALFORMED_RESULT_ISSUES: readonly StandardSchemaIssue[] = [
  { message: 'Schema validator returned a malformed result' },
];

function settleSchemaResult(
  result: unknown,
  onSuccess: (val: never) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  if (!isObj(result) || Array.isArray(result)) return onIssues(MALFORMED_RESULT_ISSUES);
  const issues = result.issues;
  if (issues !== undefined) {
    return onIssues(
      Array.isArray(issues) ? (issues as readonly StandardSchemaIssue[]) : MALFORMED_RESULT_ISSUES
    );
  }
  return onSuccess(result.value as never);
}

export function runStandardSchemaSnapshot<T>(
  snap: StandardSchemaSnapshot<T> | undefined,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  if (snap === undefined) return onIssues(MALFORMED_RESULT_ISSUES);
  const result = snap.validate.call(snap.std, value);
  return isThenable(result)
    ? Promise.resolve(result).then((resolved) => settleSchemaResult(resolved, onSuccess, onIssues))
    : settleSchemaResult(result, onSuccess, onIssues);
}

export function runStandardSchemaSyncOrAsync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  return runStandardSchemaSnapshot(readStandardSchema<T>(schema), value, onSuccess, onIssues);
}
