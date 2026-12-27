import {
  ValidationError as CoreValidationError,
} from '@nextrush/errors';
import { formatStandardIssues, isStandardSchema, readStandardSchema } from '@nextrush/schema';
import type { StandardSchemaSnapshot } from '@nextrush/schema';
export { isStandardSchema };
import { isThenable } from '@nextrush/http-codec/thenable';
import { ClassError } from './errors.js';
import {
  BODY_READER,
  type RouteContext,
  type StandardSchemaIssue,
  type StandardSchemaResult,
  type ValidateOptions,
  type ValidationInput,
  type ValidationTargetSpec,
} from './types.js';

interface CachedTargetSnapshots {
  readonly body?: StandardSchemaSnapshot;
  readonly query?: StandardSchemaSnapshot;
  readonly params?: StandardSchemaSnapshot;
  readonly headers?: StandardSchemaSnapshot;
}

const VALIDATED_SPEC_SNAPSHOTS = new WeakMap<ValidationTargetSpec, CachedTargetSnapshots>();

const MALFORMED_SCHEMA_ISSUES: readonly StandardSchemaIssue[] = Object.freeze([
  { message: 'Schema validator returned a malformed result' },
]);

function invokeSnapshot(snap: StandardSchemaSnapshot, input: unknown): unknown {
  return snap.validate.call(snap.std, input);
}

function readResultIssues(res: unknown): readonly StandardSchemaIssue[] | undefined {
  if (res === null || typeof res !== 'object' || Array.isArray(res)) {
    return MALFORMED_SCHEMA_ISSUES;
  }
  const issues = (res as { issues?: unknown }).issues;
  if (issues === undefined) return undefined;
  return Array.isArray(issues) ? (issues as readonly StandardSchemaIssue[]) : MALFORMED_SCHEMA_ISSUES;
}

function hasLazyBodyReader(ctx: RouteContext): boolean {
  if (typeof ctx.readBody === 'function') return true;
  const reader: unknown = ctx[BODY_READER];
  if (typeof reader === 'function') return true;
  return (
    reader !== null &&
    typeof reader === 'object' &&
    typeof (reader as { read?: unknown }).read === 'function'
  );
}

function readLazyBody(ctx: RouteContext): Promise<unknown> {
  if (typeof ctx.readBody === 'function') {
    return ctx.readBody();
  }
  const reader: unknown = ctx[BODY_READER];
  if (typeof reader === 'function') {
    return Promise.resolve((reader as () => unknown)());
  }
  if (
    reader !== null &&
    typeof reader === 'object' &&
    typeof (reader as { read?: unknown }).read === 'function'
  ) {
    return Promise.resolve((reader as { read: () => unknown }).read());
  }
  return Promise.resolve(ctx.body);
}

const EMPTY_VALIDATED_BAG: Readonly<ValidatedBag> = Object.freeze({
  body: undefined,
  query: undefined,
  params: undefined,
  headers: undefined,
});

export type ValidationTarget = 'body' | 'query' | 'params' | 'headers';

export class ValidationError extends CoreValidationError {
  readonly target: ValidationTarget;
  readonly schemaIssues: readonly StandardSchemaIssue[];

  constructor(
    target: ValidationTarget,
    issues: readonly StandardSchemaIssue[],
    status = 400,
  ) {
    const first = issues[0]?.message ?? 'Invalid input';
    super(
      formatStandardIssues(issues),
      `Validation failed for ${target}: ${first}`,
      status,
    );
    this.name = 'ValidationError';
    this.target = target;
    this.schemaIssues = Object.freeze([...issues]);
  }
}

export function normalizeValidationSpec(input: ValidationInput): ValidationTargetSpec {
  const rootSnap = readStandardSchema(input);
  if (rootSnap !== undefined) {
    const spec: ValidationTargetSpec = { body: rootSnap.schema };
    VALIDATED_SPEC_SNAPSHOTS.set(spec, { body: rootSnap });
    return spec;
  }
  const targetSpec = input as ValidationTargetSpec;
  const targets = [
    ['body', targetSpec.body],
    ['query', targetSpec.query],
    ['params', targetSpec.params],
    ['headers', targetSpec.headers],
  ] as const;
  let hasAny = false;
  let bodySnap: StandardSchemaSnapshot | undefined;
  let querySnap: StandardSchemaSnapshot | undefined;
  let paramsSnap: StandardSchemaSnapshot | undefined;
  let headersSnap: StandardSchemaSnapshot | undefined;
  for (const [name, schema] of targets) {
    if (schema === undefined) continue;
    hasAny = true;
    const snap = readStandardSchema(schema);
    if (snap === undefined) {
      throw new ClassError(
        `@Validate({ ${name} }) requires a valid Standard Schema V1 implementation.`,
        'CLASS_INVALID_VALIDATION_SPEC',
        { fix: `Pass a Standard Schema V1 implementation for "${name}".` },
      );
    }
    if (name === 'body') bodySnap = snap;
    else if (name === 'query') querySnap = snap;
    else if (name === 'params') paramsSnap = snap;
    else headersSnap = snap;
  }
  if (!hasAny) {
    throw new ClassError(
      '@Validate(...) requires a Standard Schema or at least one of { body, query, params, headers }.',
      'CLASS_INVALID_VALIDATION_SPEC',
      { fix: 'Pass a Standard Schema or an object with at least one of body, query, params, or headers.' },
    );
  }
  VALIDATED_SPEC_SNAPSHOTS.set(targetSpec, {
    ...(bodySnap !== undefined ? { body: bodySnap } : {}),
    ...(querySnap !== undefined ? { query: querySnap } : {}),
    ...(paramsSnap !== undefined ? { params: paramsSnap } : {}),
    ...(headersSnap !== undefined ? { headers: headersSnap } : {}),
  });
  return targetSpec;
}

export interface ValidatedBag {
  body: unknown;
  query: unknown;
  params: unknown;
  headers?: unknown;
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters
export function validated<T extends Partial<ValidatedBag> = ValidatedBag>(ctx: RouteContext): T {
  const bag = ctx.state.validated;
  if (bag !== undefined && bag !== null && typeof bag === 'object') {
    return bag as T;
  }
  return EMPTY_VALIDATED_BAG as T;
}

export const VALIDATION_ABORTED = Symbol('nextrush:class:validationAborted');

function isThenableResult(value: unknown): value is PromiseLike<StandardSchemaResult<unknown>> {
  return isThenable(value);
}

function failValidation(
  ctx: RouteContext,
  target: ValidationTarget,
  issues: readonly StandardSchemaIssue[],
  errorStatus: number,
  shortCircuit: boolean,
): typeof VALIDATION_ABORTED {
  if (!shortCircuit) {
    throw new ValidationError(target, issues, errorStatus);
  }
  const first = issues[0]?.message ?? 'Invalid input';
  ctx.json(
    {
      error: `Validation failed for ${target}: ${first}`,
      code: 'VALIDATION_ERROR',
      target,
      issues,
    },
    errorStatus,
  );
  return VALIDATION_ABORTED;
}

function ensureValidatedBag(ctx: RouteContext): ValidatedBag {
  const existing = ctx.state.validated;
  if (existing !== undefined && existing !== null && typeof existing === 'object') {
    return existing as ValidatedBag;
  }
  const bag: ValidatedBag = { body: undefined, query: undefined, params: undefined, headers: undefined };
  ctx.state.validated = bag;
  return bag;
}

function assignCtxBody(ctx: RouteContext, nextBody: unknown): void {
  try {
    (ctx as { body?: unknown }).body = nextBody;
  } catch {
    try {
      Object.defineProperty(ctx, 'body', {
        value: nextBody,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } catch {
      return;
    }
  }
}

function commitBody(ctx: RouteContext, value: unknown, rawBody: unknown): void {
  const existing = ctx.state.validated;
  if (existing !== undefined && existing !== null && typeof existing === 'object') {
    (existing as ValidatedBag).body = value;
  } else {
    ctx.state.validated = { body: value, query: undefined, params: undefined, headers: undefined };
  }
  if (value !== rawBody) {
    assignCtxBody(ctx, value);
  }
}

function commitQuery(ctx: RouteContext, value: unknown): void {
  const existing = ctx.state.validated;
  if (existing !== undefined && existing !== null && typeof existing === 'object') {
    (existing as ValidatedBag).query = value;
  } else {
    ctx.state.validated = { body: undefined, query: value, params: undefined, headers: undefined };
  }
}

function commitParams(ctx: RouteContext, value: unknown): void {
  const existing = ctx.state.validated;
  if (existing !== undefined && existing !== null && typeof existing === 'object') {
    (existing as ValidatedBag).params = value;
  } else {
    ctx.state.validated = { body: undefined, query: undefined, params: value, headers: undefined };
  }
}

function readHeadersObject(ctx: RouteContext): Record<string, string | string[] | undefined> {
  const raw = ctx.headers as unknown;
  const out: Record<string, string | string[] | undefined> = {};
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return out;
  }
  if (raw instanceof Headers && typeof raw.forEach === 'function') {
    raw.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  const rec = raw as Record<string, string | string[] | undefined>;
  for (const key in rec) {
    if (Object.hasOwn(rec, key)) {
      out[key.toLowerCase()] = rec[key];
    }
  }
  return out;
}

function commitHeaders(ctx: RouteContext, value: unknown): void {
  const existing = ctx.state.validated;
  if (existing !== undefined && existing !== null && typeof existing === 'object') {
    (existing as ValidatedBag).headers = value;
  } else {
    ctx.state.validated = { body: undefined, query: undefined, params: undefined, headers: value };
  }
}

type StandardInterface = StandardSchemaSnapshot;

export type ValidationOutcome = undefined | typeof VALIDATION_ABORTED;
export type CompiledValidatorFn = (
  ctx: RouteContext,
) => ValidationOutcome | Promise<ValidationOutcome>;

async function finishBodyAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  rawBody: unknown,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  const res: unknown = await pending;
  const issues = readResultIssues(res);
  if (issues !== undefined) return failValidation(ctx, 'body', issues, errorStatus, shortCircuit);
  commitBody(ctx, (res as { value: unknown }).value, rawBody);
  return undefined;
}

function validateRawBody(
  rawBody: unknown,
  ctx: RouteContext,
  bodyStd: StandardInterface,
  errorStatus: number,
  shortCircuit: boolean,
): ValidationOutcome | Promise<ValidationOutcome> {
  const res = invokeSnapshot(bodyStd, rawBody);
  if (isThenableResult(res)) {
    return finishBodyAsync(ctx, res, rawBody, errorStatus, shortCircuit);
  }
  const issues = readResultIssues(res);
  if (issues !== undefined) return failValidation(ctx, 'body', issues, errorStatus, shortCircuit);
  commitBody(ctx, (res as { value: unknown }).value, rawBody);
  return undefined;
}

function readAndValidateBodyAsync(
  ctx: RouteContext,
  bodyStd: StandardInterface,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  return readLazyBody(ctx).then((rawBody) =>
    validateRawBody(rawBody, ctx, bodyStd, errorStatus, shortCircuit),
  );
}

async function finishFieldAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  target: 'query' | 'params' | 'headers',
  commit: (ctx: RouteContext, value: unknown) => void,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  const res: unknown = await pending;
  const issues = readResultIssues(res);
  if (issues !== undefined) return failValidation(ctx, target, issues, errorStatus, shortCircuit);
  commit(ctx, (res as { value: unknown }).value);
  return undefined;
}

function finishQueryAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  return finishFieldAsync(ctx, pending, 'query', commitQuery, errorStatus, shortCircuit);
}

function finishParamsAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  return finishFieldAsync(ctx, pending, 'params', commitParams, errorStatus, shortCircuit);
}

function finishHeadersAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  return finishFieldAsync(ctx, pending, 'headers', commitHeaders, errorStatus, shortCircuit);
}

async function resumeMultiAsync(
  ctx: RouteContext,
  stage: 'readBody' | 'body' | 'query' | 'params' | 'headers',
  pending: PromiseLike<unknown> | undefined,
  bodyStd: StandardInterface | undefined,
  queryStd: StandardInterface | undefined,
  paramsStd: StandardInterface | undefined,
  headersStd: StandardInterface | undefined,
  bodyVal: unknown,
  queryVal: unknown,
  paramsVal: unknown,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  let finalBody = bodyVal;
  let finalQuery = queryVal;
  let finalParams = paramsVal;
  let finalHeaders: unknown;

  if (stage === 'readBody') {
    const rawBody = await readLazyBody(ctx);
    const res: unknown = await invokeSnapshot(bodyStd!, rawBody);
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'body', issues, errorStatus, shortCircuit);
    finalBody = (res as { value: unknown }).value;
  } else if (stage === 'body') {
    const res: unknown = await pending;
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'body', issues, errorStatus, shortCircuit);
    finalBody = (res as { value: unknown }).value;
  }

  if (stage === 'query') {
    const res: unknown = await pending;
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'query', issues, errorStatus, shortCircuit);
    finalQuery = (res as { value: unknown }).value;
  } else if ((stage === 'readBody' || stage === 'body') && queryStd !== undefined) {
    const res: unknown = await invokeSnapshot(queryStd, ctx.query);
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'query', issues, errorStatus, shortCircuit);
    finalQuery = (res as { value: unknown }).value;
  }

  if (stage === 'params') {
    const res: unknown = await pending;
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'params', issues, errorStatus, shortCircuit);
    finalParams = (res as { value: unknown }).value;
  } else if (
    (stage === 'readBody' || stage === 'body' || stage === 'query') &&
    paramsStd !== undefined
  ) {
    const res: unknown = await invokeSnapshot(paramsStd, ctx.params);
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'params', issues, errorStatus, shortCircuit);
    finalParams = (res as { value: unknown }).value;
  }

  if (stage === 'headers') {
    const res: unknown = await pending;
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'headers', issues, errorStatus, shortCircuit);
    finalHeaders = (res as { value: unknown }).value;
  } else if (headersStd !== undefined) {
    const res: unknown = await invokeSnapshot(headersStd, readHeadersObject(ctx));
    const issues = readResultIssues(res);
    if (issues !== undefined) return failValidation(ctx, 'headers', issues, errorStatus, shortCircuit);
    finalHeaders = (res as { value: unknown }).value;
  }

  const bag = ensureValidatedBag(ctx);
  if (bodyStd !== undefined) {
    bag.body = finalBody;
    assignCtxBody(ctx, finalBody);
  }
  if (queryStd !== undefined) {
    bag.query = finalQuery;
  }
  if (paramsStd !== undefined) {
    bag.params = finalParams;
  }
  if (headersStd !== undefined) {
    bag.headers = finalHeaders;
  }
  return undefined;
}

export function compileValidator(
  spec: ValidationTargetSpec,
  options?: ValidateOptions,
  shortCircuit = false,
): CompiledValidatorFn {
  const errorStatus = options?.errorStatus ?? 400;
  if (!Number.isInteger(errorStatus) || errorStatus < 400 || errorStatus > 599) {
    throw new ClassError(
      `@Validate errorStatus must be an HTTP 4xx/5xx integer (got ${String(errorStatus)}).`,
      'CLASS_INVALID_VALIDATION_STATUS',
      { fix: 'Pass an integer HTTP status code between 400 and 599 to @Validate({ errorStatus }).' },
    );
  }

  const cached = VALIDATED_SPEC_SNAPSHOTS.get(spec);
  const bodyStd = cached?.body ?? (spec.body ? readStandardSchema(spec.body) : undefined);
  const queryStd = cached?.query ?? (spec.query ? readStandardSchema(spec.query) : undefined);
  const paramsStd = cached?.params ?? (spec.params ? readStandardSchema(spec.params) : undefined);
  const headersStd = cached?.headers ?? (spec.headers ? readStandardSchema(spec.headers) : undefined);

  if (
    bodyStd !== undefined &&
    queryStd === undefined &&
    paramsStd === undefined &&
    headersStd === undefined
  ) {
    return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
      if (ctx[BODY_READER] !== undefined && hasLazyBodyReader(ctx)) {
        return readAndValidateBodyAsync(ctx, bodyStd, errorStatus, shortCircuit);
      }
      const raw = ctx.body;
      if (raw === undefined && typeof ctx.readBody === 'function') {
        return readAndValidateBodyAsync(ctx, bodyStd, errorStatus, shortCircuit);
      }
      const res = invokeSnapshot(bodyStd, raw);
      if (isThenableResult(res)) {
        return finishBodyAsync(ctx, res, raw, errorStatus, shortCircuit);
      }
      const issues = readResultIssues(res);
      if (issues !== undefined) {
        return failValidation(ctx, 'body', issues, errorStatus, shortCircuit);
      }
      const val = (res as { value: unknown }).value;
      if (ctx.state.validated === undefined) {
        ctx.state.validated = { body: val, query: undefined, params: undefined, headers: undefined };
        if (val !== raw) assignCtxBody(ctx, val);
      } else {
        commitBody(ctx, val, raw);
      }
      return undefined;
    };
  }

  if (
    queryStd !== undefined &&
    bodyStd === undefined &&
    paramsStd === undefined &&
    headersStd === undefined
  ) {
    return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
      const res = invokeSnapshot(queryStd, ctx.query);
      if (isThenableResult(res)) {
        return finishQueryAsync(ctx, res, errorStatus, shortCircuit);
      }
      const issues = readResultIssues(res);
      if (issues !== undefined) return failValidation(ctx, 'query', issues, errorStatus, shortCircuit);
      commitQuery(ctx, (res as { value: unknown }).value);
      return undefined;
    };
  }

  if (
    paramsStd !== undefined &&
    bodyStd === undefined &&
    queryStd === undefined &&
    headersStd === undefined
  ) {
    return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
      const res = invokeSnapshot(paramsStd, ctx.params);
      if (isThenableResult(res)) {
        return finishParamsAsync(ctx, res, errorStatus, shortCircuit);
      }
      const issues = readResultIssues(res);
      if (issues !== undefined) return failValidation(ctx, 'params', issues, errorStatus, shortCircuit);
      commitParams(ctx, (res as { value: unknown }).value);
      return undefined;
    };
  }

  if (
    headersStd !== undefined &&
    bodyStd === undefined &&
    queryStd === undefined &&
    paramsStd === undefined
  ) {
    return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
      const res = invokeSnapshot(headersStd, readHeadersObject(ctx));
      if (isThenableResult(res)) {
        return finishHeadersAsync(ctx, res, errorStatus, shortCircuit);
      }
      const issues = readResultIssues(res);
      if (issues !== undefined) return failValidation(ctx, 'headers', issues, errorStatus, shortCircuit);
      commitHeaders(ctx, (res as { value: unknown }).value);
      return undefined;
    };
  }

  return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
    let bodyVal: unknown;
    let queryVal: unknown;
    let paramsVal: unknown;
    let headersVal: unknown;

    if (bodyStd !== undefined) {
      if (ctx[BODY_READER] !== undefined && hasLazyBodyReader(ctx)) {
        return resumeMultiAsync(
          ctx,
          'readBody',
          undefined,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          undefined,
          undefined,
          undefined,
          errorStatus,
          shortCircuit,
        );
      }
      const raw = ctx.body;
      if (raw === undefined && typeof ctx.readBody === 'function') {
        return resumeMultiAsync(
          ctx,
          'readBody',
          undefined,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          undefined,
          undefined,
          undefined,
          errorStatus,
          shortCircuit,
        );
      }
      const bodyRes = invokeSnapshot(bodyStd, raw);
      if (isThenableResult(bodyRes)) {
        return resumeMultiAsync(
          ctx,
          'body',
          bodyRes,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          undefined,
          undefined,
          undefined,
          errorStatus,
          shortCircuit,
        );
      }
      const bodyIssues = readResultIssues(bodyRes);
      if (bodyIssues !== undefined) return failValidation(ctx, 'body', bodyIssues, errorStatus, shortCircuit);
      bodyVal = (bodyRes as { value: unknown }).value;
    }

    if (queryStd !== undefined) {
      const queryRes = invokeSnapshot(queryStd, ctx.query);
      if (isThenableResult(queryRes)) {
        return resumeMultiAsync(
          ctx,
          'query',
          queryRes,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          bodyVal,
          undefined,
          undefined,
          errorStatus,
          shortCircuit,
        );
      }
      const queryIssues = readResultIssues(queryRes);
      if (queryIssues !== undefined) return failValidation(ctx, 'query', queryIssues, errorStatus, shortCircuit);
      queryVal = (queryRes as { value: unknown }).value;
    }

    if (paramsStd !== undefined) {
      const paramsRes = invokeSnapshot(paramsStd, ctx.params);
      if (isThenableResult(paramsRes)) {
        return resumeMultiAsync(
          ctx,
          'params',
          paramsRes,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          bodyVal,
          queryVal,
          undefined,
          errorStatus,
          shortCircuit,
        );
      }
      const paramsIssues = readResultIssues(paramsRes);
      if (paramsIssues !== undefined) return failValidation(ctx, 'params', paramsIssues, errorStatus, shortCircuit);
      paramsVal = (paramsRes as { value: unknown }).value;
    }

    if (headersStd !== undefined) {
      const headersRes = invokeSnapshot(headersStd, readHeadersObject(ctx));
      if (isThenableResult(headersRes)) {
        return resumeMultiAsync(
          ctx,
          'headers',
          headersRes,
          bodyStd,
          queryStd,
          paramsStd,
          headersStd,
          bodyVal,
          queryVal,
          paramsVal,
          errorStatus,
          shortCircuit,
        );
      }
      const headersIssues = readResultIssues(headersRes);
      if (headersIssues !== undefined) {
        return failValidation(ctx, 'headers', headersIssues, errorStatus, shortCircuit);
      }
      headersVal = (headersRes as { value: unknown }).value;
    }

    const existing = ctx.state.validated;
    if (existing !== undefined && existing !== null && typeof existing === 'object') {
      const bag = existing as ValidatedBag;
      if (bodyStd !== undefined) {
        bag.body = bodyVal;
        if (ctx.body !== bodyVal) assignCtxBody(ctx, bodyVal);
      }
      if (queryStd !== undefined) bag.query = queryVal;
      if (paramsStd !== undefined) bag.params = paramsVal;
      if (headersStd !== undefined) bag.headers = headersVal;
    } else {
      const bag: ValidatedBag = {
        body: bodyStd !== undefined ? bodyVal : undefined,
        query: queryStd !== undefined ? queryVal : undefined,
        params: paramsStd !== undefined ? paramsVal : undefined,
        headers: headersStd !== undefined ? headersVal : undefined,
      };
      ctx.state.validated = bag;
      if (bodyStd !== undefined && ctx.body !== bodyVal) assignCtxBody(ctx, bodyVal);
    }
    return undefined;
  };
}
