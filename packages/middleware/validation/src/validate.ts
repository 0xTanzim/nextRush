import { NextRushError, toError, ValidationError, type ValidationIssue } from '@nextrush/errors';
import { isPlainMetadataContainer, readDataProperty } from '@nextrush/http-codec/metadata';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import { isThenable } from '@nextrush/http-codec/thenable';
import { isStandardSchema } from '@nextrush/schema';
import {
  forwardStageMeta,
  ROUTE_METADATA,
  StageEffects,
  stampMiddlewareMeta,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type {
  BodyReaderCarrier,
  Context,
  MetadataContribution,
  Middleware,
  Next,
  StandardSchemaV1,
} from '@nextrush/types';
import { runSchemaSyncOrAsync } from './run-schema.js';
import type {
  InferValidated,
  RequestSchemas,
  ValidateOptions,
  ValidatedAccessor,
  ValidatedInput,
  ValidationTarget,
} from './types.js';

const VALIDATED_STATE_KEY = 'validated';


function toRejectedValidation(err: unknown, errorStatus: number): Promise<never> {
  if (err instanceof ValidationError) {
    return Promise.reject(
      err.status === errorStatus
        ? err
        : new ValidationError(err.issues, err.message, errorStatus)
    );
  }
  return Promise.reject(toError(err));
}

export function validate(
  arg: StandardSchemaV1 | RequestSchemas,
  options: ValidateOptions = {}
): Middleware {
  const schemas = normalizeSchemas(arg);
  const errorStatus = options.errorStatus ?? 400;

  assertValidErrorStatus(errorStatus);

  const bodySchema = schemas.body;
  const querySchema = schemas.query;
  const paramsSchema = schemas.params;
  const headersSchema = schemas.headers;
  const singleBodyOnly =
    bodySchema !== undefined &&
    querySchema === undefined &&
    paramsSchema === undefined &&
    headersSchema === undefined;
  const singleQueryOnly =
    bodySchema === undefined &&
    querySchema !== undefined &&
    paramsSchema === undefined &&
    headersSchema === undefined;

  const middleware: Middleware = (ctx: Context, next: Next): Promise<void> => {
    if (singleQueryOnly) {
      try {
        const res = runSchemaSyncOrAsync(querySchema, ctx.query, 'query');
        if (isThenable(res)) {
          return Promise.resolve(res).then(
            (coerced) => {
              commitValidated(
                ctx,
                false,
                undefined,
                undefined,
                true,
                coerced,
                false,
                undefined,
                false,
                undefined
              );
              return next();
            },
            (err: unknown) => toRejectedValidation(err, errorStatus)
          );
        }
        commitValidated(
          ctx,
          false,
          undefined,
          undefined,
          true,
          res,
          false,
          undefined,
          false,
          undefined
        );
        return next();
      } catch (err) {
        return toRejectedValidation(err, errorStatus);
      }
    }

    let bodyValue: unknown;
    if (bodySchema) {
      // Check BODY_READER before touching ctx.body: in lazy mode reading ctx.body throws BODY_NOT_READ until reader.read() settles.
      const reader = (ctx as BodyReaderCarrier)[BODY_READER];
      if (reader !== undefined) {
        return continueValidationAsync(
          ctx,
          next,
          schemas,
          errorStatus,
          -1,
          reader.read(),
          undefined,
          undefined,
          false,
          false,
          undefined,
          false,
          undefined,
          false,
          undefined
        );
      }
      const eagerBody = (ctx as { body?: unknown }).body;
      if (eagerBody === undefined) {
        return continueValidationAsync(
          ctx,
          next,
          schemas,
          errorStatus,
          -1,
          ctx.readBody(),
          undefined,
          undefined,
          false,
          false,
          undefined,
          false,
          undefined,
          false,
          undefined
        );
      }
      bodyValue = eagerBody;
      if (singleBodyOnly) {
        try {
          const res = runSchemaSyncOrAsync(bodySchema, bodyValue, 'body');
          if (isThenable(res)) {
            return Promise.resolve(res).then(
              (coerced) => {
                commitValidated(
                  ctx,
                  true,
                  coerced,
                  bodyValue,
                  false,
                  undefined,
                  false,
                  undefined,
                  false,
                  undefined
                );
                return next();
              },
              (err: unknown) => toRejectedValidation(err, errorStatus)
            );
          }
          commitValidated(
            ctx,
            true,
            res,
            bodyValue,
            false,
            undefined,
            false,
            undefined,
            false,
            undefined
          );
          return next();
        } catch (err) {
          return toRejectedValidation(err, errorStatus);
        }
      }
    }

    let issues: ValidationIssue[] | undefined;
    let anyFailed = false;
    let coercedBody: unknown;
    let bodyValidated = false;
    let coercedQuery: unknown;
    let queryValidated = false;
    let coercedParams: unknown;
    let paramsValidated = false;
    let coercedHeaders: unknown;
    let headersValidated = false;

    for (let i = 0; i < 4; i++) {
      const schema =
        i === 0 ? bodySchema : i === 1 ? querySchema : i === 2 ? paramsSchema : headersSchema;
      if (!schema) continue;
      const target: ValidationTarget =
        i === 0 ? 'body' : i === 1 ? 'query' : i === 2 ? 'params' : 'headers';
      const value =
        i === 0 ? bodyValue : i === 1 ? ctx.query : i === 2 ? ctx.params : ctx.headers;

      try {
        const res = runSchemaSyncOrAsync(schema, value, target);
        if (isThenable(res)) {
          return continueValidationAsync(
            ctx,
            next,
            schemas,
            errorStatus,
            i,
            Promise.resolve(res),
            bodyValue,
            issues,
            anyFailed,
            bodyValidated,
            coercedBody,
            queryValidated,
            coercedQuery,
            paramsValidated,
            coercedParams
          );
        }
        if (i === 0) {
          coercedBody = res;
          bodyValidated = true;
        } else if (i === 1) {
          coercedQuery = res;
          queryValidated = true;
        } else if (i === 2) {
          coercedParams = res;
          paramsValidated = true;
        } else {
          coercedHeaders = res;
          headersValidated = true;
        }
      } catch (err) {
        if (err instanceof ValidationError) {
          issues = appendIssues(issues, err.issues);
          anyFailed = true;
        } else {
          return Promise.reject(toError(err));
        }
      }
    }

    if (anyFailed) {
      return Promise.reject(new ValidationError(issues ?? [], undefined, errorStatus));
    }

    commitValidated(
      ctx,
      bodyValidated,
      coercedBody,
      bodyValue,
      queryValidated,
      coercedQuery,
      paramsValidated,
      coercedParams,
      headersValidated,
      coercedHeaders
    );

    return next();
  };

  Object.defineProperty(middleware, ROUTE_METADATA, {
    value: { request: schemas } satisfies MetadataContribution,
    enumerable: false,
  });

  stampMiddlewareMeta(middleware, { name: 'validate', category: 'validation' }, { configurable: true });

  return tagStageEffects(
    middleware,
    StageEffects.VALIDATES_INPUT | (bodySchema !== undefined ? StageEffects.READS_BODY : StageEffects.NONE)
  );
}

function appendIssues(
  issues: ValidationIssue[] | undefined,
  nextIssues: readonly ValidationIssue[]
): ValidationIssue[] {
  if (issues === undefined) {
    return [...nextIssues];
  }
  issues.push(...nextIssues);
  return issues;
}

function commitValidated(
  ctx: Context,
  bodyValidated: boolean,
  coercedBody: unknown,
  rawBody: unknown,
  queryValidated: boolean,
  coercedQuery: unknown,
  paramsValidated: boolean,
  coercedParams: unknown,
  headersValidated: boolean,
  coercedHeaders: unknown
): void {
  if (bodyValidated && coercedBody !== rawBody) {
    ctx.body = coercedBody;
  }

  const state = ((ctx as { state?: Record<string, unknown> }).state ??= {});
  const previous = state[VALIDATED_STATE_KEY];
  const validatedInput: ValidatedInput =
    previous !== null && typeof previous === 'object' ? { ...previous } : {};
  if (bodyValidated) validatedInput.body = coercedBody;
  if (queryValidated) validatedInput.query = coercedQuery;
  if (paramsValidated) validatedInput.params = coercedParams;
  if (headersValidated) validatedInput.headers = coercedHeaders;
  state[VALIDATED_STATE_KEY] = validatedInput;
}

async function continueValidationAsync(
  ctx: Context,
  next: Next,
  schemas: RequestSchemas,
  errorStatus: number,
  startIdx: number,
  pending: Promise<unknown>,
  bodyValueArg: unknown,
  issuesArg: ValidationIssue[] | undefined,
  anyFailedArg: boolean,
  bodyValidatedArg: boolean,
  coercedBodyArg: unknown,
  queryValidatedArg: boolean,
  coercedQueryArg: unknown,
  paramsValidatedArg: boolean,
  coercedParamsArg: unknown
): Promise<void> {
  let bodyValue = bodyValueArg;
  let issues = issuesArg;
  let anyFailed = anyFailedArg;
  let bodyValidated = bodyValidatedArg;
  let coercedBody = coercedBodyArg;
  let queryValidated = queryValidatedArg;
  let coercedQuery = coercedQueryArg;
  let paramsValidated = paramsValidatedArg;
  let coercedParams = coercedParamsArg;
  let headersValidated = false;
  let coercedHeaders: unknown;

  let i = startIdx;
  if (i === -1) {
    bodyValue = await pending;
    if (bodyValue === undefined && hasUnparsedBody(ctx)) {
      throw new NextRushError(
        'validate(): the request has a body but ctx.readBody() resolved to undefined. ' +
          'A body schema requires a body parser — install one before this middleware, ' +
          "e.g. `app.use(bodyParser())` from '@nextrush/body-parser'.",
        {
          code: 'VALIDATION_BODY_PARSER_REQUIRED',
          status: 500,
        }
      );
    }
    i = 0;
  }

  for (; i < 4; i++) {
    const schema =
      i === 0 ? schemas.body : i === 1 ? schemas.query : i === 2 ? schemas.params : schemas.headers;
    if (!schema) continue;
    const target: ValidationTarget =
      i === 0 ? 'body' : i === 1 ? 'query' : i === 2 ? 'params' : 'headers';
    const value =
      i === 0 ? bodyValue : i === 1 ? ctx.query : i === 2 ? ctx.params : ctx.headers;

    try {
      const validated = await (i === startIdx
        ? pending
        : runSchemaSyncOrAsync(schema, value, target));
      if (i === 0) {
        coercedBody = validated;
        bodyValidated = true;
      } else if (i === 1) {
        coercedQuery = validated;
        queryValidated = true;
      } else if (i === 2) {
        coercedParams = validated;
        paramsValidated = true;
      } else {
        coercedHeaders = validated;
        headersValidated = true;
      }
    } catch (err) {
      if (err instanceof ValidationError) {
        issues = appendIssues(issues, err.issues);
        anyFailed = true;
      } else {
        throw toError(err);
      }
    }
  }

  if (anyFailed) {
    throw new ValidationError(issues ?? [], undefined, errorStatus);
  }

  commitValidated(
    ctx,
    bodyValidated,
    coercedBody,
    bodyValue,
    queryValidated,
    coercedQuery,
    paramsValidated,
    coercedParams,
    headersValidated,
    coercedHeaders
  );

  return next();
}

export function validatedHandler<S extends RequestSchemas>(
  schemas: S,
  handler: (ctx: Context, input: InferValidated<S>) => unknown,
  options?: ValidateOptions
): Middleware {
  const inner = validate(schemas, options);
  const mw: Middleware = (ctx: Context) =>
    inner(ctx, () =>
      Promise.resolve(handler(ctx, getValidated(ctx) as InferValidated<S>)).then(() => undefined)
    );
  return forwardStageMeta(inner, mw);
}

export function createValidate(defaultOptions: ValidateOptions = {}): typeof validate {
  if (defaultOptions.errorStatus !== undefined) {
    assertValidErrorStatus(defaultOptions.errorStatus);
  }

  return function configuredValidate(
    arg: StandardSchemaV1 | RequestSchemas,
    options?: ValidateOptions
  ): Middleware {
    return validate(arg, options ? { ...defaultOptions, ...options } : defaultOptions);
  };
}

function getValidated(ctx: Context): ValidatedInput {
  const state = (ctx as { state?: Record<string, unknown> } | undefined)?.state;
  const stored = state?.[VALIDATED_STATE_KEY];
  if (stored === null || typeof stored !== 'object') return {};
  return stored;
}

export const validated: ValidatedAccessor = Object.assign(
  (ctx: Context) => getValidated(ctx),
  {
    query: (ctx: Context) => getValidated(ctx).query,
    params: (ctx: Context) => getValidated(ctx).params,
    body: (ctx: Context) => getValidated(ctx).body,
    headers: (ctx: Context) => getValidated(ctx).headers,
  }
) as unknown as ValidatedAccessor;

function assertValidErrorStatus(errorStatus: number): void {
  if (!Number.isInteger(errorStatus) || errorStatus < 400 || errorStatus > 499) {
    // ax-allow: web-spec
    throw new RangeError(
      `validate(): errorStatus must be an integer between 400 and 499 ` +
        `(a validation failure is a client error, never a success or a server fault). ` +
        `Received: ${String(errorStatus)}.`
    );
  }
}

function hasUnparsedBody(ctx: Context): boolean {
  const contentLength = ctx.get('content-length');
  if (contentLength !== undefined) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > 0) return true;
  }
  const transferEncoding = ctx.get('transfer-encoding');
  if (transferEncoding !== undefined && transferEncoding.length > 0) return true;
  return false;
}

const VALID_TARGETS: readonly string[] = ['body', 'query', 'params', 'headers'];

function normalizeSchemas(arg: StandardSchemaV1 | RequestSchemas): RequestSchemas {
  const candidate: unknown = arg;
  if (isStandardSchema(candidate)) return { body: candidate };
  if (!isPlainMetadataContainer(candidate)) {
    // ax-allow: web-spec
    throw new TypeError(
      'validate(): expected a Standard Schema or a { body, query, params, headers } schema map. ' +
        `Received: ${describe(candidate)}.`
    );
  }

  const record = candidate;
  const keys = Object.keys(record);
  const unknown = keys.filter((key) => !VALID_TARGETS.includes(key));
  if (unknown.length > 0) {
    // ax-allow: web-spec
    throw new TypeError(
      `validate(): unknown schema target${unknown.length > 1 ? 's' : ''} ` +
        `${unknown.map((k) => `"${k}"`).join(', ')}. ` +
        `Valid targets are: body, query, params, headers. ` +
        `(A misspelled target would validate nothing and silently pass every request.)`
    );
  }

  const normalized: {
    body?: StandardSchemaV1;
    query?: StandardSchemaV1;
    params?: StandardSchemaV1;
    headers?: StandardSchemaV1;
  } = {};
  for (const key of keys) {
    const schema = readDataProperty(record, key);
    if (schema === undefined) {
      if (Object.getOwnPropertyDescriptor(record, key)?.get !== undefined) {
        // ax-allow: web-spec
        throw new TypeError(
          `validate(): the "${key}" target must be a plain data property containing a Standard Schema.`
        );
      }
      continue;
    }
    if (!isStandardSchema(schema)) {
      // ax-allow: web-spec
      throw new TypeError(
        `validate(): the "${key}" target is not a Standard Schema ` +
          `(it must have a "~standard" property). Received: ${describe(schema)}.`
      );
    }
    normalized[key as ValidationTarget] = schema;
  }

  return normalized;
}

function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return `an array of length ${String(value.length)}`;
  const keys = Object.keys(value).join(', ');
  return `an object with keys [${keys}]`;
}
