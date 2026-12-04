/**
 * @nextrush/validation - Validation Middleware
 *
 * `validate()` is the one public entry point. Pass a schema to validate the
 * request body, or a `{ body, query, params }` map to validate several parts
 * at once. On success the coerced body replaces `ctx.body`, and every coerced
 * target is exposed on `ctx.state.validated` (read it with `validated(ctx)`);
 * `ctx.query` and `ctx.params` are validated but left unmodified so their
 * declared string-map types stay honest (see the package README §5).
 * On failure it throws the framework's existing `ValidationError`, aggregating
 * every issue across every target.
 */

import { ValidationError, type ValidationIssue } from '@nextrush/errors';
import {
  BODY_READER,
  ROUTE_METADATA,
  type BodyReaderCarrier,
  type Context,
  type MetadataContribution,
  type Middleware,
  type Next,
  type StandardSchemaV1,
} from '@nextrush/types';
import { runSchemaSyncOrAsync } from './run-schema.js';
import type { RequestSchemas, ValidateOptions, ValidatedAccessor, ValidatedInput } from './types.js';

/**
 * The `ctx.state` key holding the coerced values. Exported only so `validated()`
 * and the tests share one definition; it is not part of the public barrel.
 */
const VALIDATED_STATE_KEY = 'validated';

/**
 * Create request-validation middleware.
 *
 * Pass a schema to validate the request **body**, or a `{ body, query, params }`
 * map to validate several parts at once. On success the coerced body replaces
 * `ctx.body` and every coerced target is exposed on `ctx.state.validated`
 * (read it with {@link validated}); `ctx.query` and `ctx.params` are validated
 * but intentionally left unmodified (see the package README). On failure it
 * throws the framework's existing `ValidationError`, aggregating every issue
 * across every target.
 *
 * @param arg - A Standard Schema (validates the body) or a per-target schema map.
 * @param options - Optional settings; `errorStatus` overrides the failure status.
 *
 * @example
 * ```ts
 * const Query = z.object({ limit: z.coerce.number().int().min(1).default(50) });
 *
 * app.get('/items', validate({ query: Query }, { errorStatus: 422 }), (ctx) => {
 *   const { query } = validated(ctx);  // { limit: number }
 *   ctx.json({ limit: query.limit });
 * });
 * ```
 */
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
  const singleBodyOnly = bodySchema !== undefined && querySchema === undefined && paramsSchema === undefined;
  const singleQueryOnly = bodySchema === undefined && querySchema !== undefined && paramsSchema === undefined;

  const middleware: Middleware = (ctx: Context, next: Next): Promise<void> => {
    if (singleQueryOnly) {
      try {
        const res = runSchemaSyncOrAsync(querySchema, ctx.query, 'query');
        if (res instanceof Promise) {
          return res.then(
            (coerced) => {
              commitValidated(ctx, false, undefined, true, coerced, false, undefined);
              return next();
            },
            (err: unknown) =>
              Promise.reject(
                err instanceof ValidationError
                  ? new ValidationError(err.issues, 'Validation failed', errorStatus)
                  : err instanceof Error
                    ? err
                    : new Error(String(err))
              )
          );
        }
        commitValidated(ctx, false, undefined, true, res, false, undefined);
        return next();
      } catch (err) {
        return Promise.reject(
          err instanceof ValidationError
            ? new ValidationError(err.issues, 'Validation failed', errorStatus)
            : err instanceof Error
              ? err
              : new Error(String(err))
        );
      }
    }

    let bodyValue: unknown;
    if (bodySchema) {
      const reader = (ctx as BodyReaderCarrier)[BODY_READER];
      const eagerBody = (ctx as { body?: unknown }).body;
      if (reader !== undefined || eagerBody === undefined) {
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
          undefined
        );
      }
      bodyValue = eagerBody;
      if (singleBodyOnly) {
        try {
          const res = runSchemaSyncOrAsync(bodySchema, bodyValue, 'body');
          if (res instanceof Promise) {
            return res.then(
              (coerced) => {
                commitValidated(ctx, true, coerced, false, undefined, false, undefined);
                return next();
              },
              (err: unknown) =>
                Promise.reject(
                  err instanceof ValidationError
                    ? new ValidationError(err.issues, 'Validation failed', errorStatus)
                    : err instanceof Error
                      ? err
                      : new Error(String(err))
                )
            );
          }
          commitValidated(ctx, true, res, false, undefined, false, undefined);
          return next();
        } catch (err) {
          return Promise.reject(
            err instanceof ValidationError
              ? new ValidationError(err.issues, 'Validation failed', errorStatus)
              : err instanceof Error
                ? err
                : new Error(String(err))
          );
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

    for (let i = 0; i < 3; i++) {
      const schema = i === 0 ? bodySchema : i === 1 ? querySchema : paramsSchema;
      if (!schema) continue;
      const target = i === 0 ? 'body' : i === 1 ? 'query' : 'params';
      const value = i === 0 ? bodyValue : i === 1 ? ctx.query : ctx.params;

      try {
        const res = runSchemaSyncOrAsync(schema, value, target);
        if (res instanceof Promise) {
          return continueValidationAsync(
            ctx,
            next,
            schemas,
            errorStatus,
            i,
            res,
            bodyValue,
            issues,
            anyFailed,
            bodyValidated,
            coercedBody,
            queryValidated,
            coercedQuery
          );
        }
        if (i === 0) {
          coercedBody = res;
          bodyValidated = true;
        } else if (i === 1) {
          coercedQuery = res;
          queryValidated = true;
        } else {
          coercedParams = res;
          paramsValidated = true;
        }
      } catch (err) {
        if (err instanceof ValidationError) {
          issues = appendIssues(issues, err.issues);
          anyFailed = true;
        } else {
          return Promise.reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    }

    if (anyFailed) {
      return Promise.reject(new ValidationError(issues ?? [], 'Validation failed', errorStatus));
    }

    commitValidated(
      ctx,
      bodyValidated,
      coercedBody,
      queryValidated,
      coercedQuery,
      paramsValidated,
      coercedParams
    );

    return next();
  };

  // Contribute the request schemas to the route metadata system, read by
  // @nextrush/router at registration (and thus by @nextrush/openapi). This is a
  // non-enumerable, internal marker — validate()'s public API is unchanged.
  Object.defineProperty(middleware, ROUTE_METADATA, {
    value: { request: schemas } satisfies MetadataContribution,
    enumerable: false,
  });

  return middleware;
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
  queryValidated: boolean,
  coercedQuery: unknown,
  paramsValidated: boolean,
  coercedParams: unknown
): void {
  if (bodyValidated) {
    ctx.body = coercedBody;
  }

  // Expose the coerced values for every configured target. `ctx.query` and
  // `ctx.params` are NOT written back: they are declared as string maps, so a
  // coerced number there would make TypeScript disagree with the runtime.
  // `ctx.state` is `unknown`-valued, so storing the coerced objects is honest.
  //
  // Merge with anything an earlier `validate()` on the same route already
  // stored, so stacking `validate({ params })` then `validate({ query })`
  // keeps both instead of the second silently clobbering the first.
  const state = ((ctx as { state?: Record<string, unknown> }).state ??= {});
  const previous = state[VALIDATED_STATE_KEY];
  const validatedInput: ValidatedInput =
    previous !== null && typeof previous === 'object' ? { ...previous } : {};
  if (bodyValidated) validatedInput.body = coercedBody;
  if (queryValidated) validatedInput.query = coercedQuery;
  if (paramsValidated) validatedInput.params = coercedParams;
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
  coercedQueryArg: unknown
): Promise<void> {
  let bodyValue = bodyValueArg;
  let issues = issuesArg;
  let anyFailed = anyFailedArg;
  let bodyValidated = bodyValidatedArg;
  let coercedBody = coercedBodyArg;
  let queryValidated = queryValidatedArg;
  let coercedQuery = coercedQueryArg;
  let paramsValidated = false;
  let coercedParams: unknown;

  let i = startIdx;
  if (i === -1) {
    bodyValue = await pending;
    if (bodyValue === undefined && hasUnparsedBody(ctx)) {
      throw new Error(
        'validate(): the request has a body but ctx.readBody() resolved to undefined. ' +
          'A body schema requires a body parser — install one before this middleware, ' +
          "e.g. `app.use(bodyParser())` from '@nextrush/body-parser'."
      );
    }
    i = 0;
  }

  for (; i < 3; i++) {
    const schema = i === 0 ? schemas.body : i === 1 ? schemas.query : schemas.params;
    if (!schema) continue;
    const target = i === 0 ? 'body' : i === 1 ? 'query' : 'params';
    const value = i === 0 ? bodyValue : i === 1 ? ctx.query : ctx.params;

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
      } else {
        coercedParams = validated;
        paramsValidated = true;
      }
    } catch (err) {
      if (err instanceof ValidationError) {
        issues = appendIssues(issues, err.issues);
        anyFailed = true;
      } else {
        throw err;
      }
    }
  }

  if (anyFailed) {
    throw new ValidationError(issues ?? [], 'Validation failed', errorStatus);
  }

  commitValidated(
    ctx,
    bodyValidated,
    coercedBody,
    queryValidated,
    coercedQuery,
    paramsValidated,
    coercedParams
  );

  return next();
}

/**
 * Create a reusable `validate` middleware preconfigured with default options.
 *
 * @param defaultOptions - Default validation settings applied to every route, e.g. `{ errorStatus: 422 }`.
 * @returns A configured `validate` function with identical signature to {@link validate}.
 *
 * @example
 * ```ts
 * // Configure project-wide validation once:
 * export const validate = createValidate({ errorStatus: 422 });
 *
 * // Use across all routers without repeating errorStatus:
 * app.get('/items', validate({ query: QuerySchema }), handler);
 * ```
 */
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

/**
 * Read the coerced values produced by {@link validate}.
 *
 * @param ctx - The request context.
 * @returns The coerced targets, or an empty object when no `validate()` ran.
 *
 * @remarks
 * `ctx.state` is `unknown`-valued, so this is the cast-free way to reach the
 * coerced values. An empty object (rather than `undefined`) is returned when
 * validation did not run, so a destructure never throws.
 *
 * Can be typed via type parameters or target-specific helpers (`validated.query(ctx)`):
 *
 * @example
 * ```ts
 * const { query } = validated<{ query: { limit: number } }>(ctx);
 * const query = validated.query<{ limit: number }>(ctx);
 * ```
 */
export const validated: ValidatedAccessor = Object.assign(
  (ctx: Context) => getValidated(ctx),
  {
    query: (ctx: Context) => getValidated(ctx).query,
    params: (ctx: Context) => getValidated(ctx).params,
    body: (ctx: Context) => getValidated(ctx).body,
  }
) as unknown as ValidatedAccessor;

/**
 * Ensure `errorStatus` is an integer between 400 and 499.
 *
 * @remarks
 * Fail fast at construction, not at request time. An out-of-range status
 * reaches `res.writeHead()`, which throws ERR_HTTP_INVALID_STATUS_CODE
 * asynchronously — that is an uncaught exception that takes down the whole
 * process, so a config typo would become a remote DoS on the first bad
 * request. Rejecting it here surfaces the mistake at startup instead.
 *
 * Bounded to 4xx on purpose: a validation failure is the client's fault, so
 * reporting it as a 5xx would both mislabel the fault and contradict this
 * framework's own rule that a 5xx never exposes its details (`base.ts`:
 * `expose = status < 500`). `ValidationError` sets `expose: true`, so a 5xx
 * here would leak every issue while claiming the server broke.
 */
function assertValidErrorStatus(errorStatus: number): void {
  if (!Number.isInteger(errorStatus) || errorStatus < 400 || errorStatus > 499) {
    throw new RangeError(
      `validate(): errorStatus must be an integer between 400 and 499 ` +
        `(a validation failure is a client error, never a success or a server fault). ` +
        `Received: ${String(errorStatus)}.`
    );
  }
}

/**
 * Whether the request advertises a body that `readBody()` did not return.
 *
 * @remarks
 * Used only to tell "the client sent nothing" apart from "no body parser is
 * installed", so the error names the real cause. A `content-length: 0` or a
 * missing content type means there is genuinely nothing to parse, and the
 * schema's own "required" error is the correct message for that.
 */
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

/** The only keys a schema map may carry. */
const VALID_TARGETS: readonly string[] = ['body', 'query', 'params'];

/**
 * Normalize `validate()`'s first argument and reject the mistakes that would
 * otherwise fail silently.
 *
 * @remarks
 * Two user errors are indistinguishable from "validate nothing" at runtime and
 * are therefore caught here, at construction:
 *
 * - **A misspelled target key.** `validate({ querys: Schema })` would validate
 *   nothing and let every request through unvalidated — the worst possible
 *   failure mode for a validation middleware, because it looks like it works.
 * - **A schema placed under a non-target key.** `validate({ user: UserSchema })`
 *   reads as "validate the user" but silently does nothing.
 *
 * An empty map stays a pass-through: that is a documented, tested contract, not
 * a typo.
 */
function normalizeSchemas(arg: StandardSchemaV1 | RequestSchemas): RequestSchemas {
  // A JS caller can pass anything; the declared type is not a runtime guarantee.
  const candidate: unknown = arg;
  if (candidate === null || typeof candidate !== 'object') {
    throw new TypeError(
      'validate(): expected a Standard Schema or a { body, query, params } schema map. ' +
        `Received: ${describe(candidate)}.`
    );
  }

  const record = candidate as Record<string, unknown>;
  if ('~standard' in record) return { body: candidate as StandardSchemaV1 };

  const keys = Object.keys(record);
  const unknown = keys.filter((key) => !VALID_TARGETS.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(
      `validate(): unknown schema target${unknown.length > 1 ? 's' : ''} ` +
        `${unknown.map((k) => `"${k}"`).join(', ')}. ` +
        `Valid targets are: body, query, params. ` +
        `(A misspelled target would validate nothing and silently pass every request.)`
    );
  }

  for (const key of keys) {
    const schema = record[key];
    if (schema === undefined) continue;
    if (schema === null || typeof schema !== 'object' || !('~standard' in schema)) {
      throw new TypeError(
        `validate(): the "${key}" target is not a Standard Schema ` +
          `(it must have a "~standard" property). Received: ${describe(schema)}.`
      );
    }
  }

  return record;
}

/**
 * Render a rejected value for an error message without risking a throw or a
 * useless `[object Object]`.
 */
function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return `an array of length ${String(value.length)}`;
  const keys = Object.keys(value).join(', ');
  return `an object with keys [${keys}]`;
}
