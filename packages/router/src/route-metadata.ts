import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  MetadataContribution,
  RouteEntry,
  RouteMetadata,
  RouteMetaMarker,
} from '@nextrush/types';

export function endpoint(metadata: MetadataContribution): RouteMetaMarker {
  return { [ROUTE_METADATA]: metadata };
}

type MutableRouteMetadata = { -readonly [K in keyof RouteMetadata]?: RouteMetadata[K] };
type MutableRecord<T> = { -readonly [K in keyof T]: T[K] };

function assignOwn<T extends Record<PropertyKey, unknown>>(target: T, source: Readonly<T>): void {
  for (const key in source) {
    if (!Object.hasOwn(source, key)) continue;
    // Match object-spread semantics for own `__proto__` keys instead of invoking the setter.
    if (key === '__proto__') {
      Object.defineProperty(target, key, {
        value: source[key],
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      target[key] = source[key];
    }
  }
}

export function mergeContributions(
  contributions: readonly MetadataContribution[]
): RouteMetadata | undefined {
  if (contributions.length === 0) return undefined;

  const meta: MutableRouteMetadata = {};
  let acceptQuery: string[] | undefined;
  let request: MutableRecord<NonNullable<RouteMetadata['request']>> | undefined;
  let responses: Record<number, NonNullable<RouteMetadata['responses']>[number]> | undefined;
  let responseDescriptions: Record<number, string> | undefined;
  let responseHeaders:
    | Record<number, MutableRecord<NonNullable<RouteMetadata['responseHeaders']>[number]>>
    | undefined;

  for (const c of contributions) {
    if (c.summary !== undefined) meta.summary = c.summary;
    if (c.description !== undefined) meta.description = c.description;
    if (c.deprecated !== undefined) meta.deprecated = c.deprecated;
    if (c.visibility !== undefined) meta.visibility = c.visibility;
    if (c.tags !== undefined) meta.tags = c.tags;
    if (c.trace !== undefined) meta.trace = c.trace;
    if (c.acceptQuery !== undefined) {
      const merged = (acceptQuery ??= []);
      for (const mediaType of c.acceptQuery) {
        if (!merged.includes(mediaType)) merged.push(mediaType);
      }
      meta.acceptQuery = merged;
    }
    if (c.statusCode !== undefined) meta.statusCode = c.statusCode;
    if (c.operationId !== undefined) meta.operationId = c.operationId;
    if (c.security !== undefined) meta.security = c.security;
    if (c.authPolicy !== undefined) meta.authPolicy = c.authPolicy;
    if (c.requestMediaType !== undefined) meta.requestMediaType = c.requestMediaType;
    if (c.responseMediaType !== undefined) meta.responseMediaType = c.responseMediaType;
    if (c.request) {
      const target = (request ??= {});
      assignOwn(target, c.request);
      meta.request = target;
    }
    if (c.responses) {
      const target = (responses ??= {});
      assignOwn(target, c.responses);
      meta.responses = target;
    }
    if (c.responseDescriptions) {
      const target = (responseDescriptions ??= {});
      assignOwn(target, c.responseDescriptions);
      meta.responseDescriptions = target;
    }
    if (c.responseHeaders) {
      const mergedHeaders = (responseHeaders ??= {});
      for (const [codeKey, headerMap] of Object.entries(c.responseHeaders)) {
        const code = Number(codeKey);
        const target = (mergedHeaders[code] ??= {});
        assignOwn(target, headerMap);
      }
      meta.responseHeaders = mergedHeaders;
    }
  }
  return meta;
}

export function readContribution(entry: RouteEntry): MetadataContribution | undefined {
  return (entry as Partial<RouteMetaMarker>)[ROUTE_METADATA];
}
