import { BODY_READER } from '@nextrush/http-codec/symbols';
import { ROUTE_METADATA, StageEffects, StageKind } from '@nextrush/stage-meta';
import type {
  BodyReaderCarrier,
  Context,
  InlineRouteContract,
  Middleware,
  RouteEntry,
  RouteMetaMarker,
  StandardSchemaIssue,
} from '@nextrush/types';
import { tagStage, tagStageEffects } from '@nextrush/stage-meta';
import {
  formatStandardIssues,
  isStandardSchema,
  readStandardSchema,
  type StandardSchemaSnapshot,
} from '@nextrush/schema';
import { isThenable } from '@nextrush/http-codec/thenable';
import { ValidationError } from '@nextrush/errors';

function throwValidationFailure(
  target: string,
  issues: readonly StandardSchemaIssue[],
): never {
  const formatted = formatStandardIssues(issues, target);
  const err = new ValidationError(formatted, 'Validation failed', 400);
  (err as { details?: Record<string, unknown> }).details = {
    target,
    issues: formatted,
  };
  throw err;
}

export function isInlineRouteContract(value: unknown): value is InlineRouteContract {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof value === 'function') return false;
  if (isStandardSchema(value)) return false;
  try {
    if (ROUTE_METADATA in value) return false;
    return (
      'body' in value ||
      'query' in value ||
      'params' in value ||
      'headers' in value ||
      'response' in value ||
      'statusCode' in value ||
      'summary' in value ||
      'description' in value ||
      'tags' in value ||
      'deprecated' in value ||
      'visibility' in value ||
      'acceptQuery' in value ||
      'trace' in value ||
      'authPolicy' in value
    );
  } catch {
    return false;
  }
}

const MALFORMED_RESULT_ISSUES: readonly StandardSchemaIssue[] = [
  { message: 'Schema validator returned a malformed result' },
];

function unwrapSchemaResult(target: string, result: unknown): unknown {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throwValidationFailure(target, MALFORMED_RESULT_ISSUES);
  }
  const issues = (result as { issues?: unknown }).issues;
  if (issues !== undefined) {
    throwValidationFailure(
      target,
      Array.isArray(issues) ? (issues as readonly StandardSchemaIssue[]) : MALFORMED_RESULT_ISSUES,
    );
  }
  return (result as { value: unknown }).value;
}

function callCompiledValidator(
  snap: StandardSchemaSnapshot<unknown> | undefined,
  target: string,
  value: unknown,
): unknown {
  if (snap === undefined) {
    throwValidationFailure(target, MALFORMED_RESULT_ISSUES);
  }
  return snap.validate.call(snap.std, value);
}

function createContractValidationStage(contract: InlineRouteContract): Middleware {
  const { params: paramsSchema, query: querySchema, headers: headersSchema, body: bodySchema, statusCode } =
    contract;
  const paramsSnap = paramsSchema !== undefined ? readStandardSchema(paramsSchema) : undefined;
  const querySnap = querySchema !== undefined ? readStandardSchema(querySchema) : undefined;
  const headersSnap = headersSchema !== undefined ? readStandardSchema(headersSchema) : undefined;
  const bodySnap = bodySchema !== undefined ? readStandardSchema(bodySchema) : undefined;
  const hasSchema =
    paramsSchema !== undefined ||
    querySchema !== undefined ||
    headersSchema !== undefined ||
    bodySchema !== undefined;

  const validateFn: Middleware = async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (paramsSchema !== undefined) {
      const raw = callCompiledValidator(paramsSnap, 'params', ctx.params);
      ctx.params = unwrapSchemaResult('params', isThenable(raw) ? await raw : raw) as Record<
        string,
        string
      >;
    }

    if (querySchema !== undefined) {
      const raw = callCompiledValidator(querySnap, 'query', ctx.query);
      (ctx as { query: unknown }).query = unwrapSchemaResult(
        'query',
        isThenable(raw) ? await raw : raw,
      );
    }

    if (headersSchema !== undefined) {
      const raw = callCompiledValidator(headersSnap, 'headers', ctx.headers);
      (ctx as { headers: unknown }).headers = unwrapSchemaResult(
        'headers',
        isThenable(raw) ? await raw : raw,
      );
    }

    if (bodySchema !== undefined) {
      const reader = (ctx as BodyReaderCarrier)[BODY_READER];
      let rawBody: unknown;
      if (reader !== undefined) {
        rawBody = await reader.read();
      } else {
        rawBody = (ctx as { body?: unknown }).body;
        if (rawBody === undefined && typeof ctx.readBody === 'function') {
          rawBody = await ctx.readBody();
        }
      }
      const raw = callCompiledValidator(bodySnap, 'body', rawBody);
      ctx.body = unwrapSchemaResult('body', isThenable(raw) ? await raw : raw);
    }

    if (statusCode !== undefined && ctx.status === 200) {
      ctx.status = statusCode;
    }

    await next();
  };

  const tagged = tagStage(validateFn, StageKind.VALIDATE);
  if (!hasSchema) return tagged;
  return tagStageEffects(
    tagged,
    StageEffects.VALIDATES_INPUT | (bodySchema !== undefined ? StageEffects.READS_BODY : 0),
  );
}

export function expandInlineContractEntries(
  entries: readonly (RouteEntry | InlineRouteContract)[],
): RouteEntry[] {
  if (entries.length === 0 || !isInlineRouteContract(entries[0])) {
    return entries as RouteEntry[];
  }

  const contract = entries[0];
  const rest = entries.slice(1) as RouteEntry[];
  const out: RouteEntry[] = [];

  const meta: Record<string, unknown> = {};
  if (contract.summary !== undefined) meta.summary = contract.summary;
  if (contract.description !== undefined) meta.description = contract.description;
  if (contract.tags !== undefined) meta.tags = contract.tags;
  if (contract.deprecated !== undefined) meta.deprecated = contract.deprecated;
  if (contract.visibility !== undefined) meta.visibility = contract.visibility;
  if (contract.acceptQuery !== undefined) meta.acceptQuery = contract.acceptQuery;
  if (contract.authPolicy !== undefined) meta.authPolicy = contract.authPolicy;
  const request: Record<string, unknown> = {};
  if (contract.body !== undefined) request.body = contract.body;
  if (contract.query !== undefined) request.query = contract.query;
  if (contract.params !== undefined) request.params = contract.params;
  if (contract.headers !== undefined) request.headers = contract.headers;
  if (Object.keys(request).length > 0) meta.request = request;
  if (contract.response !== undefined) meta.responses = contract.response;
  if (contract.statusCode !== undefined) meta.statusCode = contract.statusCode;
  if (contract.trace !== undefined) meta.trace = contract.trace;

  if (Object.keys(meta).length > 0) {
    const marker: RouteMetaMarker = { [ROUTE_METADATA]: meta };
    out.push(marker);
  }

  if (
    contract.params !== undefined ||
    contract.query !== undefined ||
    contract.headers !== undefined ||
    contract.body !== undefined ||
    contract.statusCode !== undefined
  ) {
    out.push(createContractValidationStage(contract));
  }

  for (const entry of rest) {
    out.push(entry);
  }
  return out;
}
