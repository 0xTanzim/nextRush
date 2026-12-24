import {
  BODY_READER,
  ROUTE_METADATA,
  StageEffects,
  StageKind,
  type BodyReaderCarrier,
  type Context,
  type InlineRouteContract,
  type Middleware,
  type RouteEntry,
  type RouteMetaMarker,
  type StandardSchemaIssue,
  type StandardSchemaV1,
} from '@nextrush/types';
import { tagStage, tagStageEffects } from '@nextrush/shared/executor';
import { isStandardSchema, runStandardSchemaSyncOrAsync } from '@nextrush/shared/schema';
import { isThenable } from '@nextrush/shared/thenable';
import { BadRequestError, toErrorEnvelope } from '@nextrush/errors';

function validationErrorEnvelope(
  target: string,
  issues: readonly StandardSchemaIssue[],
) {
  return toErrorEnvelope(
    new BadRequestError('Validation failed', { details: { target, issues } }),
  );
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

type SchemaOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly issues: readonly StandardSchemaIssue[] };

function runContractSchema(
  schema: StandardSchemaV1,
  value: unknown,
): SchemaOutcome | Promise<SchemaOutcome> {
  return runStandardSchemaSyncOrAsync(
    schema,
    value,
    (coerced): SchemaOutcome => ({ ok: true, value: coerced }),
    (issues): SchemaOutcome => ({ ok: false, issues }),
  ) as SchemaOutcome | Promise<SchemaOutcome>;
}

function sendValidationFailure(ctx: Context, target: string, issues: readonly StandardSchemaIssue[]): void {
  ctx.status = 400;
  ctx.json(validationErrorEnvelope(target, issues));
}

function createContractValidationStage(contract: InlineRouteContract): Middleware {
  const { params: paramsSchema, query: querySchema, headers: headersSchema, body: bodySchema, statusCode } =
    contract;
  const hasSchema =
    paramsSchema !== undefined ||
    querySchema !== undefined ||
    headersSchema !== undefined ||
    bodySchema !== undefined;

  const validateFn: Middleware = async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (paramsSchema !== undefined) {
      const r = runContractSchema(paramsSchema, ctx.params);
      const res = isThenable(r) ? await r : r;
      if (!res.ok) {
        sendValidationFailure(ctx, 'params', res.issues);
        return;
      }
      ctx.params = res.value as Record<string, string>;
    }

    if (querySchema !== undefined) {
      const r = runContractSchema(querySchema, ctx.query);
      const res = isThenable(r) ? await r : r;
      if (!res.ok) {
        sendValidationFailure(ctx, 'query', res.issues);
        return;
      }
      (ctx as { query: unknown }).query = res.value;
    }

    if (headersSchema !== undefined) {
      const r = runContractSchema(headersSchema, ctx.headers);
      const res = isThenable(r) ? await r : r;
      if (!res.ok) {
        sendValidationFailure(ctx, 'headers', res.issues);
        return;
      }
      (ctx as { headers: unknown }).headers = res.value;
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
      const r = runContractSchema(bodySchema, rawBody);
      const res = isThenable(r) ? await r : r;
      if (!res.ok) {
        sendValidationFailure(ctx, 'body', res.issues);
        return;
      }
      ctx.body = res.value;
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
