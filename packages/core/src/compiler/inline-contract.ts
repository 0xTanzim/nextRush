import {
  ROUTE_METADATA,
  StageEffects,
  StageKind,
  type Context,
  type InlineRouteContract,
  type Middleware,
  type RouteEntry,
  type RouteMetaMarker,
  type StandardSchemaV1,
} from '@nextrush/types';
import { tagStage, tagStageEffects } from '@nextrush/shared/executor';

export function isInlineRouteContract(value: unknown): value is InlineRouteContract {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof value === 'function') return false;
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
}

async function validateStandardSchema(
  schema: StandardSchemaV1,
  value: unknown
): Promise<{ ok: true; value: unknown } | { ok: false; issues: readonly { message: string; path?: readonly unknown[] }[] }> {
  const result = await schema['~standard'].validate(value);
  if ('issues' in result && result.issues !== undefined) {
    return { ok: false, issues: result.issues };
  }
  return { ok: true, value: result.value };
}

function createContractValidationStage(contract: InlineRouteContract): Middleware {
  const { params: paramsSchema, query: querySchema, headers: headersSchema, body: bodySchema, statusCode } =
    contract;

  const validateFn: Middleware = async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (paramsSchema !== undefined) {
      const res = await validateStandardSchema(paramsSchema, ctx.params);
      if (!res.ok) {
        ctx.status = 400;
        ctx.json({ error: 'Validation failed', target: 'params', issues: res.issues });
        return;
      }
      ctx.params = res.value as Record<string, string>;
    }

    if (querySchema !== undefined) {
      const res = await validateStandardSchema(querySchema, ctx.query);
      if (!res.ok) {
        ctx.status = 400;
        ctx.json({ error: 'Validation failed', target: 'query', issues: res.issues });
        return;
      }
      (ctx as { query: unknown }).query = res.value;
    }

    if (headersSchema !== undefined) {
      const res = await validateStandardSchema(headersSchema, ctx.headers);
      if (!res.ok) {
        ctx.status = 400;
        ctx.json({ error: 'Validation failed', target: 'headers', issues: res.issues });
        return;
      }
      (ctx as { headers: unknown }).headers = res.value;
    }

    if (bodySchema !== undefined) {
      let rawBody: unknown = ctx.body;
      if (rawBody === undefined && typeof ctx.readBody === 'function') {
        rawBody = await ctx.readBody();
      }
      const res = await validateStandardSchema(bodySchema, rawBody);
      if (!res.ok) {
        ctx.status = 400;
        ctx.json({ error: 'Validation failed', target: 'body', issues: res.issues });
        return;
      }
      ctx.body = res.value;
    }

    if (statusCode !== undefined && ctx.status === 200) {
      ctx.status = statusCode;
    }

    await next();
  };

  return tagStageEffects(tagStage(validateFn, StageKind.VALIDATE), StageEffects.VALIDATES_INPUT | (bodySchema !== undefined ? StageEffects.READS_BODY : 0));
}

export function expandInlineContractEntries(
  entries: readonly (RouteEntry | InlineRouteContract)[]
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
