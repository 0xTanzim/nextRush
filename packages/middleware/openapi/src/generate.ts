import { HTTP_STATUS_MESSAGES } from '@nextrush/errors';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  HostInspectionPort,
  ParamConstraintIR,
  ParamDescriptorIR,
  StandardSchemaV1,
} from '@nextrush/types';
import {
  defaultConvert,
  resolveConverter,
  stripNestedDollarSchema,
  type SchemaIo,
} from './json-schema.js';
import type {
  OpenApiAppInspectionMount,
  OpenApiAppSource,
  OpenApiDocument,
  OpenApiGeneratorOptions,
  SchemaConverter,
} from './types.js';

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

const NEXTRUSH_ERROR_ENVELOPE_SCHEMA = {
  type: 'object',
  required: ['schema', 'error', 'code', 'message', 'status'],
  properties: {
    schema: { type: 'string', const: 'nextrush.error.v1' },
    error: { type: 'string' },
    code: { type: 'string' },
    message: { type: 'string' },
    status: { type: 'integer' },
    fix: { type: 'string' },
    retryable: { type: 'boolean' },
    requestId: { type: 'string' },
  },
} as const;

export class OpenApiConfigError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fix?: string;
  readonly [NEXTRUSH_ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500, fix?: string) {
    super(message);
    this.name = 'OpenApiConfigError';
    this.code = code;
    this.status = status;
    if (fix !== undefined) this.fix = fix;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
      ...(this.fix !== undefined ? { fix: this.fix } : {}),
    };
  }
}

interface ParsedPathSegments {
  readonly template: string;
  readonly params: readonly string[];
}

function parsePathForOpenApi(rawPath: string): ParsedPathSegments {
  if (rawPath === '' || rawPath === '/') {
    return { template: '/', params: [] };
  }
  const leadingSlash = rawPath.startsWith('/');
  const outParts: string[] = [];
  const params: string[] = [];
  const len = rawPath.length;
  let pos = 0;
  let idx = 0;

  while (pos <= len) {
    const slash = rawPath.indexOf('/', pos);
    const end = slash === -1 ? len : slash;
    const seg = rawPath.slice(pos, end);
    if (idx === 0 && leadingSlash && seg === '') {
      outParts.push('');
    } else if (seg === '') {
      outParts.push('');
    } else if (seg === '*') {
      params.push('wildcard');
      outParts.push('{wildcard}');
    } else if (seg.startsWith('*') && seg.length > 1) {
      const name = seg.slice(1);
      params.push(name);
      outParts.push(`{${name}}`);
    } else if (seg.startsWith(':')) {
      const rest = seg.slice(1);
      if (rest.endsWith('?') && !rest.includes('<') && !rest.includes('(')) {
        throw new OpenApiConfigError(
          'NR_OPENAPI_INVALID_PATH',
          `Optional route parameter segment "${seg}" in "${rawPath}" cannot be represented as a single OpenAPI path template.`,
          500,
          'Register explicit non-optional routes instead of ":param?".'
        );
      }
      const ltIdx = rest.indexOf('<');
      const parenIdx = rest.indexOf('(');
      const cutIdx =
        ltIdx >= 0 && parenIdx >= 0
          ? Math.min(ltIdx, parenIdx)
          : ltIdx >= 0
            ? ltIdx
            : parenIdx;
      const name = (cutIdx >= 0 ? rest.slice(0, cutIdx) : rest).trim();
      if (name.length === 0) {
        throw new OpenApiConfigError(
          'NR_OPENAPI_INVALID_PATH',
          `Empty parameter name in route path "${rawPath}".`,
          500,
          'Provide a valid parameter name after ":" (e.g. "/users/:id").'
        );
      }
      if (name.endsWith('?')) {
        throw new OpenApiConfigError(
          'NR_OPENAPI_INVALID_PATH',
          `Optional route parameter segment "${seg}" in "${rawPath}" cannot be represented cleanly.`,
          500,
          'Register explicit non-optional routes instead of ":param?".'
        );
      }
      params.push(name);
      outParts.push(`{${name}}`);
    } else {
      outParts.push(seg);
    }
    if (slash === -1) break;
    pos = slash + 1;
    idx++;
  }

  return {
    template: outParts.join('/'),
    params,
  };
}

export function toOpenApiPath(path: string): string {
  return parsePathForOpenApi(path).template;
}

export function extractPathParams(path: string): string[] {
  return [...parsePathForOpenApi(path).params];
}

const FORBIDDEN_HEADER_PARAMS = new Set(['accept', 'content-type', 'authorization']);
const BODYLESS_ANY_METHOD_VERBS = new Set(['get', 'head', 'options']);

function isExcluded(path: string, exclude: readonly string[] | undefined): boolean {
  if (!exclude) return false;
  return exclude.some((prefix) => {
    if (prefix === '/') return true;
    const normalized = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    return path === normalized || path.startsWith(`${normalized}/`);
  });
}

function asObject(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

function collectObjectProps(
  schema: unknown,
  out: Map<string, { schema: unknown; required: boolean }>,
  seen: WeakSet<object>
): void {
  const obj = asObject(schema);
  if (!obj || seen.has(obj)) return;
  seen.add(obj);
  const requiredList = Array.isArray(obj.required) ? (obj.required as unknown[]) : [];
  const required = new Set(requiredList.filter((x): x is string => typeof x === 'string'));
  const props = asObject(obj.properties);
  if (props) {
    for (const name of Object.keys(props)) {
      const existing = out.get(name);
      out.set(name, {
        schema: props[name],
        required: (existing?.required ?? false) || required.has(name),
      });
    }
  }
  if (Array.isArray(obj.allOf)) {
    for (const sub of obj.allOf) {
      collectObjectProps(sub, out, seen);
    }
  }
}

function objectProps(
  schema: unknown
): { name: string; schema: unknown; required: boolean }[] {
  const collected = new Map<string, { schema: unknown; required: boolean }>();
  collectObjectProps(schema, collected, new WeakSet<object>());
  return [...collected.entries()].map(([name, info]) => ({
    name,
    schema: info.schema,
    required: info.required,
  }));
}

function hasRootSelfRef(value: unknown, seen = new WeakSet<object>()): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => hasRootSelfRef(item, seen));
  }
  const obj = value as Record<string, unknown>;
  if (obj.$ref === '#') return true;
  for (const val of Object.values(obj)) {
    if (hasRootSelfRef(val, seen)) return true;
  }
  return false;
}

function rewriteSchemaRefs(
  value: unknown,
  selfRefName: string | undefined,
  defsMap: ReadonlyMap<string, string>,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => rewriteSchemaRefs(item, selfRefName, defsMap, seen));
    }
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '$defs') continue;
      if (k === '$ref' && typeof v === 'string') {
        if (v === '#' && selfRefName !== undefined) {
          out[k] = `#/components/schemas/${selfRefName}`;
          continue;
        }
        if (v.startsWith('#/$defs/')) {
          const defKey = v.slice('#/$defs/'.length);
          const mapped = defsMap.get(defKey);
          if (mapped !== undefined) {
            out[k] = `#/components/schemas/${mapped}`;
            continue;
          }
        }
      }
      out[k] = rewriteSchemaRefs(v, selfRefName, defsMap, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function parseParamConstraint(raw: string): ParamConstraintIR | undefined {
  if (raw === 'int' || raw === 'uuid' || raw === 'slug' || raw === 'alpha' || raw === 'alnum') {
    return { kind: raw, raw };
  }
  if (raw.includes('|')) {
    return { kind: 'enum', raw, values: raw.split('|') };
  }
  return undefined;
}

function parsePrefixParams(prefix: string): {
  readonly params: ParamDescriptorIR[];
  readonly segmentCount: number;
} {
  const segs = prefix.split('/').filter(Boolean);
  const params: ParamDescriptorIR[] = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg?.startsWith(':')) continue;
    const rest = seg.slice(1);
    const ltIdx = rest.indexOf('<');
    if (ltIdx < 0) continue;
    const gtIdx = rest.indexOf('>', ltIdx + 1);
    const name = rest.slice(0, ltIdx).trim();
    const rawConstraint = gtIdx > ltIdx ? rest.slice(ltIdx + 1, gtIdx).trim() : '';
    const constraint = parseParamConstraint(rawConstraint);
    if (name.length > 0 && constraint !== undefined) {
      params.push({ name, segmentIndex: i, constraint });
    }
  }
  return { params, segmentCount: segs.length };
}

const DENIED_OPENAPI_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function propSchema(schema: unknown, name: string): unknown {
  if (DENIED_OPENAPI_KEYS.has(name)) return undefined;
  const props = asObject(asObject(schema)?.properties);
  return props && Object.hasOwn(props, name) ? props[name] : undefined;
}

function constraintToSchema(constraint?: ParamConstraintIR): Record<string, unknown> {
  if (!constraint) return { type: 'string' };
  switch (constraint.kind) {
    case 'int':
      return { type: 'integer', minimum: 0 };
    case 'uuid':
      return { type: 'string', format: 'uuid' };
    case 'slug':
      return { type: 'string', pattern: '^[a-z0-9-]+$' };
    case 'alpha':
      return { type: 'string', pattern: '^[A-Za-z]+$' };
    case 'alnum':
      return { type: 'string', pattern: '^[A-Za-z0-9]+$' };
    case 'enum':
      return { type: 'string', enum: [...constraint.values] };
  }
}

function deriveBaseOperationId(route: CompiledRouteIR, verb: string): string {
  const cleanPattern = toOpenApiPath(route.pattern);
  const slug = cleanPattern.split(/[^A-Za-z0-9$]+/).filter(Boolean).join('_');
  return `${verb}${slug ? `_${slug}` : ''}`;
}

function allocateOperationId(
  route: CompiledRouteIR,
  verb: string,
  usedIds: Set<string>
): string {
  const explicit = route.metadata?.operationId;
  if (explicit && !usedIds.has(explicit)) {
    usedIds.add(explicit);
    return explicit;
  }

  const base = explicit ?? deriveBaseOperationId(route, verb);
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }

  const structuralTag = route.isWildcard
    ? `${base}_wildcard`
    : route.params.length > 0 || route.pattern.includes(':')
      ? `${base}_param`
      : `${base}_static`;
  if (!usedIds.has(structuralTag)) {
    usedIds.add(structuralTag);
    return structuralTag;
  }

  let suffix = 2;
  while (usedIds.has(`${base}_${String(suffix)}`)) {
    suffix++;
  }
  const unique = `${base}_${String(suffix)}`;
  usedIds.add(unique);
  return unique;
}

class SchemaRegistry {
  private readonly totalCounts = new Map<StandardSchemaV1, number>();
  private readonly counts: Record<SchemaIo, Map<StandardSchemaV1, number>> = {
    input: new Map(),
    output: new Map(),
  };
  private readonly converted: Record<SchemaIo, Map<StandardSchemaV1, unknown>> = {
    input: new Map(),
    output: new Map(),
  };
  private readonly refNames: Record<SchemaIo, Map<StandardSchemaV1, string>> = {
    input: new Map(),
    output: new Map(),
  };
  private readonly serializedByName = new Map<string, string>();
  private readonly usedComponentNames = new Set<string>(['NextRushErrorEnvelope']);
  readonly componentSchemas: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  private readonly convert: SchemaConverter;
  private readonly onSchemaError?: OpenApiGeneratorOptions['onSchemaError'];

  constructor(
    convert: SchemaConverter,
    onSchemaError?: OpenApiGeneratorOptions['onSchemaError']
  ) {
    this.convert = convert;
    this.onSchemaError = onSchemaError;
  }

  countRouteSchemas(route: CompiledRouteIR): void {
    const md = route.metadata;
    if (!md) return;
    const req = md.request;
    if (req?.body) this.bump(req.body, 'input');
    if (req?.query) this.bump(req.query, 'input');
    if (req?.params) this.bump(req.params, 'input');
    if (req?.headers) this.bump(req.headers, 'input');
    if (md.responses) {
      for (const schema of Object.values(md.responses)) {
        this.bump(schema, 'output');
      }
    }
    if (md.responseHeaders) {
      for (const hdrMap of Object.values(md.responseHeaders)) {
        for (const h of Object.values(hdrMap)) {
          if (h.schema) this.bump(h.schema, 'output');
        }
      }
    }
  }

  private bump(schema: StandardSchemaV1, io: SchemaIo): void {
    const map = this.counts[io];
    map.set(schema, (map.get(schema) ?? 0) + 1);
    this.totalCounts.set(schema, (this.totalCounts.get(schema) ?? 0) + 1);
  }

  private allocateName(rawCandidate: string): string {
    const rawSanitized = rawCandidate.replace(/[^A-Za-z0-9._-]+/g, '_') || 'Schema';
    const sanitized = DENIED_OPENAPI_KEYS.has(rawSanitized) ? 'Schema' : rawSanitized;
    let candidate = sanitized;
    let idx = 2;
    while (this.usedComponentNames.has(candidate) || DENIED_OPENAPI_KEYS.has(candidate)) {
      candidate = `${sanitized}_${String(idx++)}`;
    }
    this.usedComponentNames.add(candidate);
    return candidate;
  }

  private hoistDefs(raw: unknown): Map<string, string> {
    const defsMap = new Map<string, string>();
    const defsObj = asObject(asObject(raw)?.$defs);
    if (!defsObj) return defsMap;
    const keys = Object.keys(defsObj);
    for (const key of keys) {
      defsMap.set(key, this.allocateName(key));
    }
    for (const key of keys) {
      const targetName = defsMap.get(key);
      if (targetName === undefined) continue;
      this.componentSchemas[targetName] = rewriteSchemaRefs(defsObj[key], undefined, defsMap);
    }
    return defsMap;
  }

  async resolveRaw(
    schema: StandardSchemaV1,
    io: SchemaIo,
    routeLabel: string,
    target: string
  ): Promise<unknown> {
    const isDefault = this.convert === defaultConvert;
    const cacheIo: SchemaIo = isDefault ? io : 'output';
    const cache = this.converted[cacheIo];
    if (cache.has(schema)) {
      return cache.get(schema);
    }
    let result: unknown = {};
    try {
      const raw = isDefault
        ? await defaultConvert(schema, io)
        : await this.convert(schema);
      result = stripNestedDollarSchema(raw);
    } catch (err: unknown) {
      if (this.onSchemaError) {
        this.onSchemaError(err, { route: routeLabel, target });
      }
      result = {};
    }
    cache.set(schema, result);
    return result;
  }

  async resolveSchemaOrRef(
    schema: StandardSchemaV1,
    io: SchemaIo,
    routeLabel: string,
    target: string,
    fallbackHint: string
  ): Promise<unknown> {
    const raw = await this.resolveRaw(schema, io, routeLabel, target);
    const totalCount = this.totalCounts.get(schema) ?? 0;
    const needsSelfHoist = hasRootSelfRef(raw);
    const defsObj = asObject(asObject(raw)?.$defs);
    if (totalCount < 2 && !needsSelfHoist) {
      if (!defsObj) return raw;
      const defsMap = this.hoistDefs(raw);
      return rewriteSchemaRefs(raw, undefined, defsMap);
    }
    const refMap = this.refNames[io];
    let name = refMap.get(schema);
    if (name === undefined) {
      const rawSerialized = JSON.stringify(raw);
      const otherIo: SchemaIo = io === 'input' ? 'output' : 'input';
      const otherName = this.refNames[otherIo].get(schema);
      if (otherName !== undefined && this.serializedByName.get(otherName) === rawSerialized) {
        name = otherName;
        refMap.set(schema, name);
      } else {
        const obj = asObject(raw);
        const titleCandidate =
          obj && typeof obj.title === 'string' && /^[A-Za-z0-9._-]+$/.test(obj.title)
            ? obj.title
            : fallbackHint;
        name = this.allocateName(titleCandidate);
        refMap.set(schema, name);
        this.serializedByName.set(name, rawSerialized);
        const defsMap = this.hoistDefs(raw);
        this.componentSchemas[name] = rewriteSchemaRefs(raw, name, defsMap);
      }
    }
    return { $ref: `#/components/schemas/${name}` };
  }
}

async function buildResponses(
  route: CompiledRouteIR,
  registry: SchemaRegistry,
  defaultErrorResponses: boolean
): Promise<Record<string, unknown>> {
  const md = route.metadata;
  const responses = md?.responses;
  const responseDescriptions = md?.responseDescriptions;
  const statusCode = md?.statusCode;
  const responseMediaType = md?.responseMediaType ?? 'application/json';
  const routeLabel = `${route.method} ${route.pattern}`;

  if (!responses) {
    const out: Record<string, unknown> = statusCode !== undefined
      ? {
          [String(statusCode)]: {
            description: responseDescriptions?.[statusCode] ?? HTTP_STATUS_MESSAGES[statusCode] ?? 'Response',
          },
        }
      : { default: { description: 'Response' } };
    if (defaultErrorResponses) {
      if (
        out['400'] === undefined &&
        (md?.request?.body || md?.request?.query || md?.request?.params || md?.request?.headers)
      ) {
        out['400'] = {
          description: 'Validation or request error',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' },
            },
          },
        };
      }
      const policy = md?.authPolicy;
      if ((policy === 'authenticated' || policy === 'authorized') && out['401'] === undefined) {
        out['401'] = {
          description: HTTP_STATUS_MESSAGES[401] ?? 'Unauthorized',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' },
            },
          },
        };
      }
      if (policy === 'authorized' && out['403'] === undefined) {
        out['403'] = {
          description: HTTP_STATUS_MESSAGES[403] ?? 'Forbidden',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' },
            },
          },
        };
      }
    }
    return out;
  }

  const out: Record<string, unknown> = {};
  for (const [status, schema] of Object.entries(responses)) {
    const code = Number(status);
    const entry: Record<string, unknown> = {
      description: responseDescriptions?.[code] ?? HTTP_STATUS_MESSAGES[code] ?? 'Response',
    };
    const headerDefs = md.responseHeaders?.[code];
    if (headerDefs !== undefined) {
      const builtHeaders: Record<string, unknown> = {};
      for (const [hName, hSpec] of Object.entries(headerDefs)) {
        builtHeaders[hName] = {
          ...(hSpec.description !== undefined ? { description: hSpec.description } : {}),
          schema: hSpec.schema
            ? await registry.resolveRaw(
                hSpec.schema,
                'output',
                routeLabel,
                `response.${status}.header.${hName}`
              )
            : { type: 'string' },
        };
      }
      entry.headers = builtHeaders;
    }
    if (code !== 204 && code !== 304) {
      entry.content = {
        [responseMediaType]: {
          schema: await registry.resolveSchemaOrRef(
            schema,
            'output',
            routeLabel,
            `response.${status}`,
            `Response_${status}`
          ),
        },
      };
    }
    out[status] = entry;
  }

  if (defaultErrorResponses) {
    const reqMeta = md.request;
    if (
      reqMeta !== undefined &&
      (reqMeta.body !== undefined ||
        reqMeta.query !== undefined ||
        reqMeta.params !== undefined ||
        reqMeta.headers !== undefined) &&
      out['400'] === undefined
    ) {
      out['400'] = {
        description: HTTP_STATUS_MESSAGES[400],
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' } },
        },
      };
    }
    const policy = md.authPolicy;
    if ((policy === 'authenticated' || policy === 'authorized') && out['401'] === undefined) {
      out['401'] = {
        description: HTTP_STATUS_MESSAGES[401] ?? 'Unauthorized',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' } },
        },
      };
    }
    if (policy === 'authorized' && out['403'] === undefined) {
      out['403'] = {
        description: HTTP_STATUS_MESSAGES[403] ?? 'Forbidden',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' } },
        },
      };
    }
  }

  return out;
}

function mergeParamSchemas(a: unknown, b: unknown): unknown {
  const aJson = JSON.stringify(a);
  const bJson = JSON.stringify(b);
  if (aJson === bJson) return a;
  const aObj = asObject(a);
  const existingOneOf: unknown[] =
    aObj && Array.isArray(aObj.oneOf) ? [...(aObj.oneOf as unknown[])] : [a];
  if (!existingOneOf.some((item) => JSON.stringify(item) === bJson)) {
    existingOneOf.push(b);
  }
  return { oneOf: existingOneOf };
}

function mergeOperations(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  if (typeof existing.summary === 'string' && typeof incoming.summary === 'string') {
    if (!existing.summary.includes(incoming.summary)) {
      existing.summary = `${existing.summary} | ${incoming.summary}`;
    }
  } else if (incoming.summary && !existing.summary) {
    existing.summary = incoming.summary;
  }

  const existingParams = Array.isArray(existing.parameters)
    ? (existing.parameters as Record<string, unknown>[])
    : [];
  const incomingParams = Array.isArray(incoming.parameters)
    ? (incoming.parameters as Record<string, unknown>[])
    : [];
  for (const incP of incomingParams) {
    const match = existingParams.find(
      (exP) => exP.name === incP.name && exP.in === incP.in
    );
    if (match) {
      match.schema = mergeParamSchemas(match.schema, incP.schema);
    } else {
      existingParams.push(incP);
    }
  }
  if (existingParams.length > 0) existing.parameters = existingParams;

  if (typeof existing.description !== 'string' && typeof incoming.description === 'string') {
    existing.description = incoming.description;
  }
  if (Array.isArray(incoming.tags)) {
    const existingTags = Array.isArray(existing.tags) ? (existing.tags as string[]) : [];
    const mergedTags = new Set<string>([...existingTags, ...(incoming.tags as string[])]);
    existing.tags = [...mergedTags];
  }
  if (incoming.requestBody) {
    if (!existing.requestBody) {
      existing.requestBody = incoming.requestBody;
    } else {
      const exContent = asObject(asObject(existing.requestBody)?.content);
      const inContent = asObject(asObject(incoming.requestBody)?.content);
      if (exContent && inContent) {
        for (const [mt, inMedia] of Object.entries(inContent)) {
          const exMedia = asObject(exContent[mt]);
          const inMediaObj = asObject(inMedia);
          if (exMedia && inMediaObj && exMedia.schema !== undefined && inMediaObj.schema !== undefined) {
            exMedia.schema = mergeParamSchemas(exMedia.schema, inMediaObj.schema);
          } else {
            exContent[mt] = inMedia;
          }
        }
      }
    }
  }
  if (Array.isArray(incoming.security)) {
    if (!Array.isArray(existing.security)) {
      existing.security = incoming.security;
    } else {
      const merged = [...(existing.security as unknown[])];
      const seen = new Set(merged.map((item) => JSON.stringify(item)));
      for (const req of incoming.security as unknown[]) {
        const key = JSON.stringify(req);
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(req);
        }
      }
      existing.security = merged;
    }
  }
  if (incoming.deprecated === true) {
    existing.deprecated = true;
  }

  const existingRes = asObject(existing.responses) ?? {};
  const incomingRes = asObject(incoming.responses) ?? {};
  const mergedRes: Record<string, unknown> = { ...existingRes };
  for (const [code, inRes] of Object.entries(incomingRes)) {
    const exResObj = asObject(mergedRes[code]);
    const inResObj = asObject(inRes);
    const exContent = asObject(exResObj?.content);
    const inContent = asObject(inResObj?.content);
    if (exContent && inContent) {
      const nextContent: Record<string, unknown> = { ...exContent };
      for (const [mt, inMedia] of Object.entries(inContent)) {
        const exMedia = asObject(nextContent[mt]);
        const inMediaObj = asObject(inMedia);
        if (exMedia && inMediaObj && exMedia.schema !== undefined && inMediaObj.schema !== undefined) {
          nextContent[mt] = {
            ...exMedia,
            schema: mergeParamSchemas(exMedia.schema, inMediaObj.schema),
          };
        } else {
          nextContent[mt] = inMedia;
        }
      }
      mergedRes[code] = { ...exResObj, content: nextContent };
    } else {
      mergedRes[code] = inRes;
    }
  }
  existing.responses = mergedRes;
  return existing;
}

async function buildOperation(
  route: CompiledRouteIR,
  verb: string,
  registry: SchemaRegistry,
  usedIds: Set<string>,
  options: OpenApiGeneratorOptions
): Promise<Record<string, unknown>> {
  const md = route.metadata;
  const routeLabel = `${route.method} ${route.pattern}`;
  const op: Record<string, unknown> = {
    operationId: allocateOperationId(route, verb, usedIds),
  };

  if (md?.summary) op.summary = md.summary;
  if (md?.description) op.description = md.description;
  if (md?.tags) op.tags = md.tags;
  if (md?.deprecated) op.deprecated = true;
  if (md?.security) {
    op.security = md.security;
  } else if (md?.authPolicy === 'public' && options.security && options.security.length > 0) {
    op.security = [];
  }

  const parameters: unknown[] = [];

  const paramsSchema = md?.request?.params
    ? await registry.resolveRaw(md.request.params, 'input', routeLabel, 'request.params')
    : undefined;
  const paramDescriptorByName = new Map(route.params.map((p) => [p.name, p]));
  const pathParamNames = extractPathParams(route.pattern);
  for (const name of pathParamNames) {
    const explicit = propSchema(paramsSchema, name);
    const irDesc = paramDescriptorByName.get(name);
    parameters.push({
      name,
      in: 'path',
      required: true,
      ...(route.isWildcard && name === 'wildcard' ? { description: 'Catch-all path tail' } : {}),
      schema: explicit ?? constraintToSchema(irDesc?.constraint),
    });
  }

  if (md?.request?.query) {
    const querySchema = await registry.resolveRaw(md.request.query, 'input', routeLabel, 'request.query');
    for (const p of objectProps(querySchema)) {
      parameters.push({ name: p.name, in: 'query', required: p.required, schema: p.schema });
    }
  }

  if (md?.request?.headers) {
    const headerSchema = await registry.resolveRaw(md.request.headers, 'input', routeLabel, 'request.headers');
    for (const p of objectProps(headerSchema)) {
      if (FORBIDDEN_HEADER_PARAMS.has(p.name.toLowerCase())) continue;
      parameters.push({ name: p.name, in: 'header', required: p.required, schema: p.schema });
    }
  }

  if (parameters.length > 0) op.parameters = parameters;

  const acceptQuery = route.acceptQuery ?? md?.acceptQuery;
  const queryAccept =
    verb === 'query' && acceptQuery !== undefined && acceptQuery.length > 0
      ? acceptQuery
      : undefined;
  const omitBodyForAnyVerb = route.isAnyMethod === true && BODYLESS_ANY_METHOD_VERBS.has(verb);

  if (md?.request?.body && !omitBodyForAnyVerb) {
    const bodySchema = await registry.resolveSchemaOrRef(
      md.request.body,
      'input',
      routeLabel,
      'request.body',
      'RequestBody'
    );
    const defaultMedia = md.requestMediaType ?? 'application/json';
    const mediaTypes = queryAccept ?? [defaultMedia];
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

  const defaultErr = options.defaultErrorResponses === true;
  const builtResponses = await buildResponses(route, registry, defaultErr);
  if (queryAccept !== undefined && builtResponses['415'] === undefined) {
    builtResponses['415'] = defaultErr
      ? {
          description: HTTP_STATUS_MESSAGES[415] ?? 'Unsupported Media Type',
          headers: {
            'Accept-Query': {
              description: 'Supported media types for HTTP QUERY requests.',
              schema: { type: 'string' },
            },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/NextRushErrorEnvelope' },
            },
          },
        }
      : { description: HTTP_STATUS_MESSAGES[415] ?? 'Unsupported Media Type' };
  }
  op.responses = builtResponses;
  return op;
}

export function collectRoutesFromApp(app: OpenApiAppSource): readonly CompiledRouteIR[] {
  const portFn = (app as unknown as Partial<Record<symbol, unknown>>)[HOST_INSPECTION_PORT];
  const routes: CompiledRouteIR[] =
    typeof portFn === 'function'
      ? [...(portFn as () => HostInspectionPort).call(app).getCompiledRoutes()]
      : [...app.compile().ir.routes];
  const inspector = app[INSPECT_PROVIDER];
  if (typeof inspector === 'function') {
    const snap = inspector.call(app) as
      | { readonly mounts?: readonly OpenApiAppInspectionMount[] }
      | undefined;
    const mounts = snap?.mounts;
    if (Array.isArray(mounts)) {
      for (const m of mounts as readonly OpenApiAppInspectionMount[]) {
        if (m.baked === true || !m.router || typeof m.router.compileRoutes !== 'function') {
          continue;
        }
        const prefix = m.prefix === '/' ? '' : m.prefix.replace(/\/+$/, '');
        const prefixInfo = parsePrefixParams(prefix);
        for (const childRoute of m.router.compileRoutes()) {
          const suffix = childRoute.pattern === '/' ? '' : childRoute.pattern;
          const fullPattern = `${prefix}${suffix}` || '/';
          const mergedParams =
            prefixInfo.params.length > 0
              ? [
                  ...prefixInfo.params,
                  ...childRoute.params.map((p) => ({
                    ...p,
                    segmentIndex: p.segmentIndex + prefixInfo.segmentCount,
                  })),
                ]
              : childRoute.params;
          routes.push({
            ...childRoute,
            pattern: fullPattern,
            params: mergedParams,
          });
        }
      }
    }
  }
  return routes;
}

export async function generateDocument(
  routes: readonly CompiledRouteIR[],
  options: OpenApiGeneratorOptions
): Promise<OpenApiDocument> {
  const requestedVersion: unknown = options.openapiVersion;
  if (
    requestedVersion !== undefined &&
    requestedVersion !== '3.1.0' &&
    requestedVersion !== '3.2.0'
  ) {
    throw new OpenApiConfigError(
      'OPENAPI_UNSUPPORTED_VERSION',
      `Unsupported openapiVersion ${JSON.stringify(requestedVersion)}. Expected '3.1.0' or '3.2.0'.`,
      500,
      "Set openapiVersion to '3.1.0' or '3.2.0' (or omit it for auto-detection)."
    );
  }

  const convert = resolveConverter(options.toJsonSchema);
  const info: Record<string, unknown> = {
    title: options.info?.title ?? 'API',
    version: options.info?.version ?? '1.0.0',
  };
  if (options.info?.summary) info.summary = options.info.summary;
  if (options.info?.description) info.description = options.info.description;
  if (options.info?.termsOfService) info.termsOfService = options.info.termsOfService;
  if (options.info?.contact) info.contact = options.info.contact;
  if (options.info?.license) info.license = options.info.license;

  const visibleRoutes: CompiledRouteIR[] = [];
  const seenAnyPatterns = new Set<string>();
  let hasQueryRoute = false;
  let usesErrorEnvelope = false;

  for (const route of routes) {
    if (route.autoHead) continue;
    if (route.metadata?.visibility === 'internal') continue;
    if (isExcluded(route.pattern, options.exclude)) continue;
    if (route.isAnyMethod) {
      if (seenAnyPatterns.has(route.pattern)) continue;
      seenAnyPatterns.add(route.pattern);
    }
    toOpenApiPath(route.pattern);
    visibleRoutes.push(route);
    const aq = route.acceptQuery ?? route.metadata?.acceptQuery;
    if ((!route.isAnyMethod && route.method === 'QUERY') || (route.isAnyMethod && aq && aq.length > 0)) {
      hasQueryRoute = true;
      if (options.defaultErrorResponses === true) usesErrorEnvelope = true;
    }
    if (
      options.defaultErrorResponses === true &&
      (route.metadata?.request?.body ||
        route.metadata?.request?.query ||
        route.metadata?.request?.params ||
        route.metadata?.request?.headers ||
        route.metadata?.authPolicy === 'authenticated' ||
        route.metadata?.authPolicy === 'authorized')
    ) {
      usesErrorEnvelope = true;
    }
  }

  if (options.openapiVersion === '3.1.0' && hasQueryRoute) {
    throw new OpenApiConfigError(
      'OPENAPI_QUERY_REQUIRES_3_2',
      'OpenAPI 3.1.0 does not support HTTP QUERY routes under PathItem.query. ' +
        "Set openapiVersion: '3.2.0' or omit openapiVersion to auto-upgrade to 3.2.0.",
      500,
      "Set openapiVersion: '3.2.0' or omit openapiVersion."
    );
  }

  const resolvedVersion = options.openapiVersion ?? (hasQueryRoute ? '3.2.0' : '3.1.0');
  const anyMethodVerbs =
    resolvedVersion === '3.2.0' ? ALL_OPENAPI_VERBS_32 : ALL_OPENAPI_VERBS_31;

  visibleRoutes.sort((a, b) => {
    const pathA = toOpenApiPath(a.pattern);
    const pathB = toOpenApiPath(b.pattern);
    if (pathA !== pathB) return pathA < pathB ? -1 : 1;
    if (a.method !== b.method) return a.method < b.method ? -1 : 1;
    return a.id - b.id;
  });

  const registry = new SchemaRegistry(convert, options.onSchemaError);
  for (const route of visibleRoutes) {
    registry.countRouteSchemas(route);
  }

  const paths: Record<string, Record<string, unknown>> = {};
  const usedIds = new Set<string>();

  for (const route of visibleRoutes) {
    const oaPath = toOpenApiPath(route.pattern);
    if (DENIED_OPENAPI_KEYS.has(oaPath)) continue;
    let pathItem = Object.hasOwn(paths, oaPath) ? paths[oaPath] : undefined;
    if (pathItem === undefined) {
      pathItem = {};
      paths[oaPath] = pathItem;
    }

    const verbs = route.isAnyMethod ? anyMethodVerbs : [route.method.toLowerCase()];
    for (const verb of verbs) {
      if (DENIED_OPENAPI_KEYS.has(verb)) continue;
      const built = await buildOperation(route, verb, registry, usedIds, options);
      const existing = Object.hasOwn(pathItem, verb)
        ? (pathItem[verb] as Record<string, unknown>)
        : undefined;
      pathItem[verb] = existing ? mergeOperations(existing, built) : built;
    }
  }

  const doc: Record<string, unknown> = { openapi: resolvedVersion, info };
  if (options.servers && options.servers.length > 0) doc.servers = options.servers;
  if (options.tags && options.tags.length > 0) doc.tags = options.tags;
  if (options.externalDocs) doc.externalDocs = options.externalDocs;
  if (options.security && options.security.length > 0) doc.security = options.security;
  doc.paths = paths;

  const schemas = { ...registry.componentSchemas };
  if (usesErrorEnvelope) {
    schemas.NextRushErrorEnvelope = NEXTRUSH_ERROR_ENVELOPE_SCHEMA;
  }

  const components: Record<string, unknown> = {};
  if (Object.keys(schemas).length > 0) components.schemas = schemas;
  if (options.securitySchemes && Object.keys(options.securitySchemes).length > 0) {
    components.securitySchemes = options.securitySchemes;
  }
  if (Object.keys(components).length > 0) {
    doc.components = components;
  }

  return doc;
}

export function createRouteCompilerFromSource(
  options: { readonly router?: { compileRoutes(): readonly CompiledRouteIR[] }; readonly app?: OpenApiAppSource }
): () => readonly CompiledRouteIR[] {
  if (options.app && options.router) {
    throw new OpenApiConfigError(
      'NR_OPENAPI_AMBIGUOUS_SOURCE',
      'Pass either `app` or `router`, not both.',
      500,
      'Provide only `{ app }` or `{ router }` in OpenApiOptions.'
    );
  }
  if (options.app) {
    const app = options.app;
    return () => collectRoutesFromApp(app);
  }
  if (options.router) {
    const router = options.router;
    return () => router.compileRoutes();
  }
  throw new OpenApiConfigError(
    'NR_OPENAPI_MISSING_SOURCE',
    'OpenApiOptions requires either `{ app }` or `{ router }`.',
    500,
    'Pass `app` (NextRush Application) or `router` (Router with compileRoutes()).'
  );
}
