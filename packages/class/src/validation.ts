import {
  ValidationError as CoreValidationError,
  type ValidationIssue,
} from '@nextrush/errors';
import { ClassError } from './errors.js';
import {
  BODY_READER,
  type RouteContext,
  type StandardSchemaIssue,
  type StandardSchemaResult,
  type StandardSchemaV1,
  type ValidateOptions,
  type ValidationInput,
  type ValidationTargetSpec,
} from './types.js';

const EMPTY_VALIDATED_BAG: Readonly<ValidatedBag> = Object.freeze({
  body: undefined,
  query: undefined,
  params: undefined,
  headers: undefined,
});

function formatStandardPath(
  path: StandardSchemaIssue['path'],
): string {
  if (!path || path.length === 0) return '';
  return path
    .map((segment) =>
      typeof segment === 'object' && 'key' in segment
        ? String(segment.key)
        : String(segment),
    )
    .join('.');
}

function toValidationIssues(issues: readonly StandardSchemaIssue[]): ValidationIssue[] {
  return issues.map((issue) => ({
    path: formatStandardPath(issue.path),
    message: issue.message,
  }));
}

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
      toValidationIssues(issues),
      `Validation failed for ${target}: ${first}`,
      status,
    );
    this.name = 'ValidationError';
    this.target = target;
    this.schemaIssues = Object.freeze([...issues]);
  }
}

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    '~standard' in value &&
    typeof (value as { '~standard'?: { validate?: unknown } })['~standard']?.validate === 'function'
  );
}

export function normalizeValidationSpec(input: ValidationInput): ValidationTargetSpec {
  if (isStandardSchema(input)) {
    return { body: input };
  }
  const hasAny = Boolean(input.body ?? input.query ?? input.params ?? input.headers);
  if (!hasAny) {
    throw new ClassError(
      '@Validate(...) requires a Standard Schema or at least one of { body, query, params, headers }.',
      'CLASS_INVALID_VALIDATION_SPEC',
      { fix: 'Pass a Standard Schema or an object with at least one of body, query, params, or headers.' },
    );
  }
  return input;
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
  return (
    value !== null &&
    value !== undefined &&
    (value as { then?: unknown }).then !== undefined &&
    typeof (value as { then?: unknown }).then === 'function'
  );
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
      // Non-configurable context: coerced body remains accessible via validated(ctx).body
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
    if (Object.prototype.hasOwnProperty.call(rec, key)) {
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

type StandardInterface = StandardSchemaV1['~standard'];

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
  const res = await pending;
  if (res.issues) return failValidation(ctx, 'body', res.issues, errorStatus, shortCircuit);
  commitBody(ctx, res.value, rawBody);
  return undefined;
}

function validateRawBody(
  rawBody: unknown,
  ctx: RouteContext,
  bodyStd: StandardInterface,
  errorStatus: number,
  shortCircuit: boolean,
): ValidationOutcome | Promise<ValidationOutcome> {
  const res = bodyStd.validate(rawBody);
  if (isThenableResult(res)) {
    return finishBodyAsync(ctx, res, rawBody, errorStatus, shortCircuit);
  }
  if (res.issues) return failValidation(ctx, 'body', res.issues, errorStatus, shortCircuit);
  commitBody(ctx, res.value, rawBody);
  return undefined;
}

function readAndValidateBodyAsync(
  ctx: RouteContext,
  bodyStd: StandardInterface,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  return ctx
    .readBody!()
    .then((rawBody) => validateRawBody(rawBody, ctx, bodyStd, errorStatus, shortCircuit));
}

async function finishQueryAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  const res = await pending;
  if (res.issues) return failValidation(ctx, 'query', res.issues, errorStatus, shortCircuit);
  commitQuery(ctx, res.value);
  return undefined;
}

async function finishParamsAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  const res = await pending;
  if (res.issues) return failValidation(ctx, 'params', res.issues, errorStatus, shortCircuit);
  commitParams(ctx, res.value);
  return undefined;
}

async function finishHeadersAsync(
  ctx: RouteContext,
  pending: PromiseLike<StandardSchemaResult<unknown>>,
  errorStatus: number,
  shortCircuit: boolean,
): Promise<ValidationOutcome> {
  const res = await pending;
  if (res.issues) return failValidation(ctx, 'headers', res.issues, errorStatus, shortCircuit);
  commitHeaders(ctx, res.value);
  return undefined;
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
    const rawBody = await ctx.readBody!();
    const res = await bodyStd!.validate(rawBody);
    if (res.issues) return failValidation(ctx, 'body', res.issues, errorStatus, shortCircuit);
    finalBody = res.value;
  } else if (stage === 'body') {
    const res = (await pending) as StandardSchemaResult<unknown>;
    if (res.issues) return failValidation(ctx, 'body', res.issues, errorStatus, shortCircuit);
    finalBody = res.value;
  }

  if (stage === 'query') {
    const res = (await pending) as StandardSchemaResult<unknown>;
    if (res.issues) return failValidation(ctx, 'query', res.issues, errorStatus, shortCircuit);
    finalQuery = res.value;
  } else if ((stage === 'readBody' || stage === 'body') && queryStd !== undefined) {
    const res = await queryStd.validate(ctx.query);
    if (res.issues) return failValidation(ctx, 'query', res.issues, errorStatus, shortCircuit);
    finalQuery = res.value;
  }

  if (stage === 'params') {
    const res = (await pending) as StandardSchemaResult<unknown>;
    if (res.issues) return failValidation(ctx, 'params', res.issues, errorStatus, shortCircuit);
    finalParams = res.value;
  } else if (
    (stage === 'readBody' || stage === 'body' || stage === 'query') &&
    paramsStd !== undefined
  ) {
    const res = await paramsStd.validate(ctx.params);
    if (res.issues) return failValidation(ctx, 'params', res.issues, errorStatus, shortCircuit);
    finalParams = res.value;
  }

  if (stage === 'headers') {
    const res = (await pending) as StandardSchemaResult<unknown>;
    if (res.issues) return failValidation(ctx, 'headers', res.issues, errorStatus, shortCircuit);
    finalHeaders = res.value;
  } else if (headersStd !== undefined) {
    const res = await headersStd.validate(readHeadersObject(ctx));
    if (res.issues) return failValidation(ctx, 'headers', res.issues, errorStatus, shortCircuit);
    finalHeaders = res.value;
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

  const bodyStd = spec.body ? spec.body['~standard'] : undefined;
  const queryStd = spec.query ? spec.query['~standard'] : undefined;
  const paramsStd = spec.params ? spec.params['~standard'] : undefined;
  const headersStd = spec.headers ? spec.headers['~standard'] : undefined;

  if (
    bodyStd !== undefined &&
    queryStd === undefined &&
    paramsStd === undefined &&
    headersStd === undefined
  ) {
    return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
      if (ctx[BODY_READER] !== undefined && typeof ctx.readBody === 'function') {
        return readAndValidateBodyAsync(ctx, bodyStd, errorStatus, shortCircuit);
      }
      const raw = ctx.body;
      if (raw === undefined && typeof ctx.readBody === 'function') {
        return readAndValidateBodyAsync(ctx, bodyStd, errorStatus, shortCircuit);
      }
      const res = bodyStd.validate(raw);
      if (
        (res as { then?: unknown }).then !== undefined &&
        typeof (res as { then?: unknown }).then === 'function'
      ) {
        return finishBodyAsync(
          ctx,
          res as PromiseLike<StandardSchemaResult<unknown>>,
          raw,
          errorStatus,
          shortCircuit,
        );
      }
      const syncRes = res as StandardSchemaResult<unknown>;
      if (syncRes.issues) {
        return failValidation(ctx, 'body', syncRes.issues, errorStatus, shortCircuit);
      }
      const val = syncRes.value;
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
      const res = queryStd.validate(ctx.query);
      if (isThenableResult(res)) {
        return finishQueryAsync(ctx, res, errorStatus, shortCircuit);
      }
      if (res.issues) return failValidation(ctx, 'query', res.issues, errorStatus, shortCircuit);
      commitQuery(ctx, res.value);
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
      const res = paramsStd.validate(ctx.params);
      if (isThenableResult(res)) {
        return finishParamsAsync(ctx, res, errorStatus, shortCircuit);
      }
      if (res.issues) return failValidation(ctx, 'params', res.issues, errorStatus, shortCircuit);
      commitParams(ctx, res.value);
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
      const res = headersStd.validate(readHeadersObject(ctx));
      if (isThenableResult(res)) {
        return finishHeadersAsync(ctx, res, errorStatus, shortCircuit);
      }
      if (res.issues) return failValidation(ctx, 'headers', res.issues, errorStatus, shortCircuit);
      commitHeaders(ctx, res.value);
      return undefined;
    };
  }

  return (ctx: RouteContext): ValidationOutcome | Promise<ValidationOutcome> => {
    let bodyVal: unknown;
    let queryVal: unknown;
    let paramsVal: unknown;
    let headersVal: unknown;

    if (bodyStd !== undefined) {
      if (ctx[BODY_READER] !== undefined && typeof ctx.readBody === 'function') {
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
      const bodyRes = bodyStd.validate(raw);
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
      if (bodyRes.issues) return failValidation(ctx, 'body', bodyRes.issues, errorStatus, shortCircuit);
      bodyVal = bodyRes.value;
    }

    if (queryStd !== undefined) {
      const queryRes = queryStd.validate(ctx.query);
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
      if (queryRes.issues) return failValidation(ctx, 'query', queryRes.issues, errorStatus, shortCircuit);
      queryVal = queryRes.value;
    }

    if (paramsStd !== undefined) {
      const paramsRes = paramsStd.validate(ctx.params);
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
      if (paramsRes.issues) return failValidation(ctx, 'params', paramsRes.issues, errorStatus, shortCircuit);
      paramsVal = paramsRes.value;
    }

    if (headersStd !== undefined) {
      const headersRes = headersStd.validate(readHeadersObject(ctx));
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
      if (headersRes.issues) {
        return failValidation(ctx, 'headers', headersRes.issues, errorStatus, shortCircuit);
      }
      headersVal = headersRes.value;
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
