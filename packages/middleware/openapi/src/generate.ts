import type { CompiledRouteIR, StandardSchemaV1 } from '@nextrush/types';
import { resolveConverter } from './json-schema.js';
import type { OpenApiDocument, OpenApiOptions, SchemaConverter } from './types.js';

const PATH_PARAM_RE = /:([A-Za-z0-9_]+)/g;

export function toOpenApiPath(path: string): string {
  return path.replace(PATH_PARAM_RE, '{$1}');
}

export function extractPathParams(path: string): string[] {
  const names: string[] = [];
  PATH_PARAM_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PATH_PARAM_RE.exec(path)) !== null) {
    if (m[1]) names.push(m[1]);
  }
  return names;
}

function isExcluded(path: string, exclude: readonly string[] | undefined): boolean {
  if (!exclude) return false;
  return exclude.some((prefix) => path.startsWith(prefix));
}

function asObject(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

function objectProps(
  schema: unknown
): { name: string; schema: unknown; required: boolean }[] {
  const obj = asObject(schema);
  if (!obj) return [];
  const props = asObject(obj.properties);
  if (!props) return [];
  const requiredList = Array.isArray(obj.required) ? (obj.required as unknown[]) : [];
  const required = new Set(requiredList.filter((x): x is string => typeof x === 'string'));
  return Object.keys(props).map((name) => ({
    name,
    schema: props[name],
    required: required.has(name),
  }));
}

function propSchema(schema: unknown, name: string): unknown {
  const props = asObject(asObject(schema)?.properties);
  return props?.[name];
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

const ALL_OPENAPI_VERBS_32 = [
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'query',
  'head',
  'options',
] as const;
const ALL_OPENAPI_VERBS_31 = ALL_OPENAPI_VERBS_32.filter((verb) => verb !== 'query');

function deriveOperationId(route: CompiledRouteIR, verb: string): string {
  const slug = route.pattern.split(/[^A-Za-z0-9]+/).filter(Boolean).join('_');
  return `${verb}${slug ? `_${slug}` : ''}`;
}

async function buildResponses(
  responses: Readonly<Record<number, StandardSchemaV1>> | undefined,
  responseDescriptions: Readonly<Record<number, string>> | undefined,
  statusCode: number | undefined,
  convert: SchemaConverter
): Promise<Record<string, unknown>> {
  if (!responses) {
    if (statusCode !== undefined) {
      return {
        [String(statusCode)]: {
          description: responseDescriptions?.[statusCode] ?? STATUS_TEXT[statusCode] ?? 'Response',
        },
      };
    }
    return { default: { description: 'Response' } };
  }
  const out: Record<string, unknown> = {};
  for (const [status, schema] of Object.entries(responses)) {
    const code = Number(status);
    out[status] = {
      description: responseDescriptions?.[code] ?? STATUS_TEXT[code] ?? 'Response',
      content: { 'application/json': { schema: await convert(schema) } },
    };
  }
  return out;
}

async function buildOperation(
  route: CompiledRouteIR,
  verb: string,
  convert: SchemaConverter
): Promise<Record<string, unknown>> {
  const md = route.metadata;
  const op: Record<string, unknown> = { operationId: deriveOperationId(route, verb) };

  if (md?.summary) op.summary = md.summary;
  if (md?.description) op.description = md.description;
  if (md?.tags) op.tags = md.tags;
  if (md?.deprecated) op.deprecated = true;

  const parameters: unknown[] = [];

  const paramsSchema = md?.request?.params ? await convert(md.request.params) : undefined;
  for (const name of extractPathParams(route.pattern)) {
    parameters.push({
      name,
      in: 'path',
      required: true,
      schema: propSchema(paramsSchema, name) ?? { type: 'string' },
    });
  }

  if (md?.request?.query) {
    const querySchema = await convert(md.request.query);
    for (const p of objectProps(querySchema)) {
      parameters.push({ name: p.name, in: 'query', required: p.required, schema: p.schema });
    }
  }

  if (md?.request?.headers) {
    const headerSchema = await convert(md.request.headers);
    for (const p of objectProps(headerSchema)) {
      parameters.push({ name: p.name, in: 'header', required: p.required, schema: p.schema });
    }
  }

  if (parameters.length > 0) op.parameters = parameters;

  const queryAccept =
    verb === 'query' && md?.acceptQuery !== undefined && md.acceptQuery.length > 0
      ? md.acceptQuery
      : undefined;

  if (md?.request?.body) {
    const bodySchema = await convert(md.request.body);
    const mediaTypes = queryAccept ?? ['application/json'];
    const content: Record<string, unknown> = {};
    for (const mediaType of mediaTypes) {
      content[mediaType] = { schema: bodySchema };
    }
    op.requestBody = {
      required: true,
      content,
    };
  } else if (queryAccept !== undefined) {
    const content: Record<string, unknown> = {};
    for (const mediaType of queryAccept) {
      content[mediaType] = {
        schema: mediaType.includes('json') ? { type: 'object' } : { type: 'string' },
      };
    }
    op.requestBody = {
      required: true,
      content,
    };
  }

  const builtResponses = await buildResponses(
    md?.responses,
    md?.responseDescriptions,
    md?.statusCode,
    convert
  );
  if (queryAccept !== undefined && builtResponses['415'] === undefined) {
    builtResponses['415'] = { description: STATUS_TEXT[415] ?? 'Unsupported Media Type' };
  }
  op.responses = builtResponses;
  return op;
}

const ERROR_BRAND = Symbol.for('nextrush.error.v1');

class OpenApiConfigError extends Error {
  readonly code: string;
  readonly status: number;
  readonly [ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'OpenApiConfigError';
    this.code = code;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

export async function generateDocument(
  routes: readonly CompiledRouteIR[],
  options: Pick<OpenApiOptions, 'info' | 'exclude' | 'toJsonSchema' | 'openapiVersion'>
): Promise<OpenApiDocument> {
  const requestedVersion: unknown = options.openapiVersion;
  if (
    requestedVersion !== undefined &&
    requestedVersion !== '3.1.0' &&
    requestedVersion !== '3.2.0'
  ) {
    throw new OpenApiConfigError(
      'OPENAPI_UNSUPPORTED_VERSION',
      `Unsupported openapiVersion ${JSON.stringify(requestedVersion)}. Expected '3.1.0' or '3.2.0'.`
    );
  }

  const convert = resolveConverter(options.toJsonSchema);
  const info: Record<string, unknown> = {
    title: options.info?.title ?? 'API',
    version: options.info?.version ?? '1.0.0',
  };
  if (options.info?.description) info.description = options.info.description;

  const visibleRoutes: CompiledRouteIR[] = [];
  const seenAnyPatterns = new Set<string>();
  let hasQueryRoute = false;
  for (const route of routes) {
    if (route.autoHead) continue;
    if (route.metadata?.visibility === 'internal') continue;
    if (isExcluded(route.pattern, options.exclude)) continue;
    if (route.isAnyMethod) {
      if (seenAnyPatterns.has(route.pattern)) continue;
      seenAnyPatterns.add(route.pattern);
    }
    visibleRoutes.push(route);
    if (!route.isAnyMethod && route.method === 'QUERY') {
      hasQueryRoute = true;
    }
  }

  if (options.openapiVersion === '3.1.0' && hasQueryRoute) {
    throw new OpenApiConfigError(
      'OPENAPI_QUERY_REQUIRES_3_2',
      'OpenAPI 3.1.0 does not support HTTP QUERY routes under PathItem.query. ' +
        "Set openapiVersion: '3.2.0' or omit openapiVersion to auto-upgrade to 3.2.0."
    );
  }

  const resolvedVersion = options.openapiVersion ?? (hasQueryRoute ? '3.2.0' : '3.1.0');
  const anyMethodVerbs =
    resolvedVersion === '3.2.0' ? ALL_OPENAPI_VERBS_32 : ALL_OPENAPI_VERBS_31;

  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of visibleRoutes) {
    const oaPath = toOpenApiPath(route.pattern);
    const pathItem = (paths[oaPath] ??= {});

    const verbs = route.isAnyMethod ? anyMethodVerbs : [route.method.toLowerCase()];
    for (const verb of verbs) {
      pathItem[verb] = await buildOperation(route, verb, convert);
    }
  }

  return { openapi: resolvedVersion, info, paths };
}
