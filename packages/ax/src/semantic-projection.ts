import { isForbiddenProtoKey, readDataProperty } from '@nextrush/http-codec/metadata';
import { readStandardSchema } from '@nextrush/schema';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  CURRENT_IR_SCHEMA_VERSION,
  isSecurityCapability,
  MIDDLEWARE_META,
  readCanonicalAuthPolicy,
  StageEffects,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  ExecutionTier,
  HttpMethod,
  ParamDescriptorIR,
  RouteAuthPolicy,
  SecurityCapability,
  SourceOrigin,
  StageIR,
} from '@nextrush/types';
import type { EpistemicState } from './types';

export interface SemanticStageProjection {
  readonly kind: number;
  readonly kindName: string;
  readonly name: string;
  readonly effects: number;
  readonly effectNames: readonly string[];
  readonly securityCapabilities?: readonly SecurityCapability[];
  readonly epistemicState: EpistemicState;
  readonly skipOnBodyless: boolean;
  readonly origin?: SourceOrigin;
}

export interface SemanticRouteProjection {
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly executionTier: ExecutionTier;
  readonly caps: number;
  readonly authPolicy?: RouteAuthPolicy;
  readonly params: readonly ParamDescriptorIR[];
  readonly isWildcard: boolean;
  readonly autoHead: boolean;
  readonly allowHeader: string;
  readonly stages: readonly SemanticStageProjection[];
  readonly metadata?: unknown;
  readonly origin?: SourceOrigin;
}

export interface SemanticAppProjection {
  readonly irSchemaVersion: typeof CURRENT_IR_SCHEMA_VERSION;
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly strict: boolean;
  readonly caseSensitive: boolean;
  readonly staticRoutes: readonly SemanticRouteProjection[];
  readonly dynamicRoutes: readonly SemanticRouteProjection[];
  readonly fallbackStages: readonly SemanticStageProjection[];
}

export interface ProjectedStandardSchema {
  readonly $standardSchema: true;
  readonly vendor: string;
  readonly version: number;
  readonly jsonSchema?: unknown;
}

const MAX_CANONICAL_DEPTH = 16;
const CIRCULAR_MARKER = '["$circular"]';
const MAX_DEPTH_MARKER = '"[MAX_DEPTH]"';
const UNSERIALIZABLE_MARKER = '"[UNSERIALIZABLE]"';

const EFFECT_ENTRIES = Object.entries(StageEffects)
  .filter(([name, bit]) => name !== 'NONE' && bit !== 0)
  .map(([name, bit]) => ({ name, bit }))
  .sort((left, right) => compareText(left.name, right.name));

const STAGE_KIND_NAMES = new Map<number, string>(
  Object.entries(StageKind).map(([name, value]) => [value, name] as const)
);

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function readPropertyValue(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function isFunctionFreePlainObject(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
  depth = 0
): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (depth > MAX_CANONICAL_DEPTH) return false;
  if (seen.has(value)) return true;
  seen.add(value);
  try {
    let keys: string[];
    try {
      keys = Object.keys(value);
    } catch {
      return false;
    }
    for (const key of keys) {
      let descriptor: PropertyDescriptor | undefined;
      try {
        descriptor = Object.getOwnPropertyDescriptor(value, key);
      } catch {
        return false;
      }
      if (descriptor === undefined) continue;
      if (descriptor.get !== undefined || descriptor.set !== undefined) return false;
      const item = descriptor.value as unknown;
      if (typeof item === 'function') return false;
      if (item === null || typeof item !== 'object') continue;
      if (item instanceof Date || item instanceof RegExp) continue;
      if (Array.isArray(item)) {
        let index = 0;
        while (index < item.length) {
          let element: unknown;
          try {
            element = item[index];
          } catch {
            return false;
          }
          if (typeof element === 'function') return false;
          if (
            element !== null &&
            typeof element === 'object' &&
            !isFunctionFreePlainObject(element, seen, depth + 1)
          ) {
            return false;
          }
          index += 1;
        }
      } else if (!isFunctionFreePlainObject(item, seen, depth + 1)) {
        return false;
      }
    }
    return true;
  } finally {
    seen.delete(value);
  }
}

export function projectStandardSchema(schema: unknown): ProjectedStandardSchema | undefined {
  const snapshot = readStandardSchema(schema);
  if (snapshot === undefined) return undefined;
  let jsonSchema: unknown;
  let includeJsonSchema = false;
  try {
    const candidate = snapshot.jsonSchema;
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      !Array.isArray(candidate) &&
      isFunctionFreePlainObject(candidate)
    ) {
      jsonSchema = candidate;
      includeJsonSchema = true;
    }
  } catch {
    includeJsonSchema = false;
  }
  return {
    $standardSchema: true,
    vendor: snapshot.vendor,
    version: snapshot.version,
    ...(includeJsonSchema ? { jsonSchema } : {}),
  };
}

export function projectMetadataValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
  depth = 0
): unknown {
  if (typeof value === 'function') {
    const standard = projectStandardSchema(value);
    return standard ?? value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_CANONICAL_DEPTH) return '[MAX_DEPTH]';
  if (seen.has(value)) return ['$circular'];
  const standard = projectStandardSchema(value);
  if (standard !== undefined) return standard;
  if (value instanceof Date || value instanceof RegExp) return value;
  seen.add(value);
  try {
    if (value instanceof Set) {
      return new Set(
        Array.from(value, (item) => projectMetadataValue(item, seen, depth + 1))
      );
    }
    if (value instanceof Map) {
      return new Map(
        Array.from(value, ([key, item]) => [
          projectMetadataValue(key, seen, depth + 1),
          projectMetadataValue(item, seen, depth + 1),
        ])
      );
    }
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      let index = 0;
      while (index < value.length) {
        let item: unknown;
        try {
          item = value[index];
        } catch {
          out.push('[UNSERIALIZABLE]');
          index += 1;
          continue;
        }
        out.push(projectMetadataValue(item, seen, depth + 1));
        index += 1;
      }
      return out;
    }
    const rec = value as Record<string, unknown>;
    let keys: string[];
    try {
      keys = Object.keys(rec).sort(compareText);
    } catch {
      return '[UNSERIALIZABLE]';
    }
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (isForbiddenProtoKey(key)) continue;
      let item: unknown;
      try {
        item = rec[key];
      } catch {
        out[key] = '[UNSERIALIZABLE]';
        continue;
      }
      if (item === undefined || typeof item === 'symbol') continue;
      if (typeof item === 'function') {
        const projectedFn = projectStandardSchema(item);
        if (projectedFn !== undefined) out[key] = projectedFn;
        continue;
      }
      out[key] = projectMetadataValue(item, seen, depth + 1);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function canonicalJson(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
  depth = 0
): string {
  if (typeof value === 'function') {
    const standard = projectStandardSchema(value);
    return standard !== undefined ? canonicalJson(standard, seen, depth) : 'null';
  }
  if (value === undefined || typeof value === 'symbol') {
    return 'null';
  }
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'bigint') return JSON.stringify(`${String(value)}n`);
  if (typeof value !== 'object') return 'null';
  if (depth > MAX_CANONICAL_DEPTH) return MAX_DEPTH_MARKER;
  if (seen.has(value)) return CIRCULAR_MARKER;
  seen.add(value);
  try {
    const standard = projectStandardSchema(value);
    if (standard !== undefined) {
      return canonicalJson(standard, seen, depth);
    }
    if (value instanceof Date) {
      return JSON.stringify([
        'Date',
        Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString(),
      ]);
    }
    if (value instanceof RegExp) {
      return JSON.stringify(['RegExp', value.source, value.flags]);
    }
    if (value instanceof Set) {
      const items = Array.from(value, (item) =>
        canonicalJson(item, seen, depth + 1)
      ).sort();
      return `["Set",[${items.join(',')}]]`;
    }
    if (value instanceof Map) {
      const entries = Array.from(
        value,
        ([key, item]) =>
          `[${canonicalJson(key, seen, depth + 1)},${canonicalJson(item, seen, depth + 1)}]`
      ).sort();
      return `["Map",[${entries.join(',')}]]`;
    }
    if (Array.isArray(value)) {
      const items: string[] = [];
      let index = 0;
      while (index < value.length) {
        let item: unknown;
        try {
          item = value[index];
        } catch {
          items.push(UNSERIALIZABLE_MARKER);
          index += 1;
          continue;
        }
        items.push(canonicalJson(item, seen, depth + 1));
        index += 1;
      }
      return `[${items.join(',')}]`;
    }
    const rec = value as Record<string, unknown>;
    let toJson: unknown;
    try {
      toJson = rec.toJSON;
    } catch {
      return UNSERIALIZABLE_MARKER;
    }
    if (typeof toJson === 'function') {
      let jsonValue: unknown;
      try {
        jsonValue = (toJson as () => unknown).call(value);
      } catch {
        return UNSERIALIZABLE_MARKER;
      }
      if (jsonValue !== value) {
        return canonicalJson(jsonValue, seen, depth + 1);
      }
    }
    let keys: string[];
    try {
      keys = Object.keys(rec).sort();
    } catch {
      return UNSERIALIZABLE_MARKER;
    }
    const parts: string[] = [];
    for (const key of keys) {
      if (isForbiddenProtoKey(key)) continue;
      let item: unknown;
      try {
        item = rec[key];
      } catch {
        parts.push(`${JSON.stringify(key)}:"[UNSERIALIZABLE]"`);
        continue;
      }
      if (item === undefined || typeof item === 'symbol') continue;
      if (typeof item === 'function') {
        const projectedFn = projectStandardSchema(item);
        if (projectedFn !== undefined) {
          parts.push(`${JSON.stringify(key)}:${canonicalJson(projectedFn, seen, depth + 1)}`);
        }
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${canonicalJson(item, seen, depth + 1)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

export function effectBitNames(mask: number): readonly string[] {
  if (typeof mask !== 'number' || mask === 0) return [];
  const names: string[] = [];
  for (const { name, bit } of EFFECT_ENTRIES) {
    if ((mask & bit) !== 0) names.push(name);
  }
  return names;
}

export function stageKindName(kind: number): string {
  return STAGE_KIND_NAMES.get(kind) ?? 'UNKNOWN';
}

function verifiedCapabilitiesOfStage(stage: StageIR): readonly SecurityCapability[] {
  if (typeof stage.fn !== 'function') return [];
  const fnCaps = classifySecurityCapabilities(stage.fn);
  if (fnCaps.length === 0) return [];
  if (!Array.isArray(stage.securityCapabilities)) return fnCaps;
  const fnSet = new Set<SecurityCapability>(fnCaps);
  const intersected = new Set<SecurityCapability>();
  for (const cap of stage.securityCapabilities) {
    if (isSecurityCapability(cap) && fnSet.has(cap)) intersected.add(cap);
  }
  return Array.from(intersected).sort();
}

function verifiedEffectsOfStage(stage: StageIR): number {
  if (typeof stage.fn !== 'function') return 0;
  const fnEffects = classifyStageEffects(stage.fn);
  if (fnEffects === 0) return 0;
  const claimed = stage.effects ?? 0;
  if (!Number.isInteger(claimed) || claimed < 0) return 0;
  if (claimed === 0) return fnEffects;
  return claimed & fnEffects;
}

export function classifyStageEpistemicState(stage: StageIR): EpistemicState {
  const claimedEffects = stage.effects ?? 0;
  const verifiedEffects = verifiedEffectsOfStage(stage);
  const verifiedCaps = verifiedCapabilitiesOfStage(stage);
  if (claimedEffects === 0 && verifiedEffects === 0 && verifiedCaps.length === 0) return 'opaque';
  if (typeof stage.fn !== 'function') return 'declared';
  if (!Number.isInteger(claimedEffects) || claimedEffects < 0) return 'declared';
  const fnEffects = classifyStageEffects(stage.fn);
  const effectsMatch = claimedEffects === 0 || (claimedEffects & ~fnEffects) === 0;
  if (stage.kind === StageKind.VALIDATE) {
    return effectsMatch ? 'enforced' : 'declared';
  }
  try {
    const meta = (stage.fn as unknown as Record<symbol, unknown>)[MIDDLEWARE_META];
    if (meta !== null && typeof meta === 'object') {
      return effectsMatch ? 'enforced' : 'declared';
    }
  } catch {
    return 'declared';
  }
  return 'declared';
}

function readOrigin(value: unknown): SourceOrigin | undefined {
  const raw = readPropertyValue(value, 'origin');
  if (raw === null || typeof raw !== 'object') return undefined;
  const file = readPropertyValue(raw, 'file');
  const line = readPropertyValue(raw, 'line');
  if (typeof file !== 'string' || typeof line !== 'number') return undefined;
  const column = readPropertyValue(raw, 'column');
  return {
    file,
    line,
    ...(typeof column === 'number' ? { column } : {}),
  };
}

export function readRouteAuthPolicy(value: unknown): RouteAuthPolicy | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const meta = readDataProperty(value, 'metadata');
  const result = readCanonicalAuthPolicy(meta);
  return result.status === 'valid' ? result.value : undefined;
}

export function projectStage(stage: StageIR): SemanticStageProjection {
  const effects = verifiedEffectsOfStage(stage);
  const origin = readOrigin(stage);
  const verifiedCaps = verifiedCapabilitiesOfStage(stage);
  const securityCapabilities = verifiedCaps.length > 0 ? verifiedCaps : undefined;
  return {
    kind: stage.kind,
    kindName: stageKindName(stage.kind),
    name: stage.name,
    effects,
    effectNames: effectBitNames(effects),
    ...(securityCapabilities !== undefined ? { securityCapabilities } : {}),
    epistemicState: classifyStageEpistemicState(stage),
    skipOnBodyless: stage.skipOnBodyless === true,
    ...(origin !== undefined ? { origin } : {}),
  };
}

export function projectRoute(route: CompiledRouteIR): SemanticRouteProjection {
  const rawParams = readPropertyValue(route, 'params');
  const params = Array.isArray(rawParams)
    ? rawParams.map((param) => projectMetadataValue(param) as ParamDescriptorIR)
    : [];
  const rawStages = readPropertyValue(route, 'stages');
  const stages = Array.isArray(rawStages)
    ? (rawStages as readonly StageIR[]).map(projectStage)
    : [];
  const rawMetadata = readDataProperty(route, 'metadata');
  const metadata = rawMetadata !== undefined ? projectMetadataValue(rawMetadata) : undefined;
  const authPolicy = readRouteAuthPolicy(route);
  const origin = readOrigin(route);
  const mountPrefix = readPropertyValue(route, 'mountPrefix');
  const allowHeader = readPropertyValue(route, 'allowHeader');
  const caps = readPropertyValue(route, 'caps');
  return {
    method: route.method,
    pattern: route.pattern,
    ...(typeof mountPrefix === 'string' ? { mountPrefix } : {}),
    executionTier: route.executionTier,
    caps: typeof caps === 'number' ? caps : 0,
    ...(authPolicy !== undefined ? { authPolicy } : {}),
    params,
    isWildcard: readPropertyValue(route, 'isWildcard') === true,
    autoHead: readPropertyValue(route, 'autoHead') === true,
    allowHeader: typeof allowHeader === 'string' ? allowHeader : '',
    stages,
    ...(metadata !== undefined ? { metadata } : {}),
    ...(origin !== undefined ? { origin } : {}),
  };
}

export interface ProjectedAppWithRoutes {
  readonly projection: SemanticAppProjection;
  readonly routesByIndex: readonly SemanticRouteProjection[];
}

export function projectAppWithRoutes(ir: CompiledAppIR): ProjectedAppWithRoutes {
  const rawRoutes = readPropertyValue(ir, 'routes');
  const routes = Array.isArray(rawRoutes) ? (rawRoutes as readonly CompiledRouteIR[]) : [];
  const routesByIndex: SemanticRouteProjection[] = new Array<SemanticRouteProjection>(routes.length);
  const staticRoutes: SemanticRouteProjection[] = [];
  const dynamicRoutes: SemanticRouteProjection[] = [];
  for (let i = 0; i < routes.length; i++) {
    const route = routes[i]!;
    const projected = projectRoute(route);
    routesByIndex[i] = projected;
    if (projected.params.length === 0 && !projected.isWildcard) {
      staticRoutes.push(projected);
    } else {
      dynamicRoutes.push(projected);
    }
  }
  staticRoutes.sort(
    (left, right) =>
      compareText(left.pattern, right.pattern) || compareText(left.method, right.method)
  );
  const rawFallback = readPropertyValue(ir, 'fallbackStages');
  const fallbackStages = Array.isArray(rawFallback)
    ? (rawFallback as readonly StageIR[]).map(projectStage)
    : [];
  return {
    routesByIndex,
    projection: {
      irSchemaVersion: ir.irSchemaVersion,
      hasTelemetry: readPropertyValue(ir, 'hasTelemetry') === true,
      isProduction: readPropertyValue(ir, 'isProduction') === true,
      strict: readPropertyValue(ir, 'strict') === true,
      caseSensitive: readPropertyValue(ir, 'caseSensitive') === true,
      staticRoutes,
      dynamicRoutes: dynamicRoutes.sort((a, b) => compareText(a.pattern, b.pattern) || compareText(a.method, b.method)),
      fallbackStages,
    },
  };
}

export function toSemanticProjection(ir: CompiledAppIR): SemanticAppProjection {
  return projectAppWithRoutes(ir).projection;
}
