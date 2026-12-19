import {
  ROUTE_METADATA,
  type MetadataContribution,
  type RouteEntry,
  type RouteMetadata,
  type RouteMetaMarker,
} from '@nextrush/types';

export function endpoint(metadata: MetadataContribution): RouteMetaMarker {
  return { [ROUTE_METADATA]: metadata };
}

type MutableRouteMetadata = { -readonly [K in keyof RouteMetadata]?: RouteMetadata[K] };

export function mergeContributions(
  contributions: readonly MetadataContribution[]
): RouteMetadata | undefined {
  if (contributions.length === 0) return undefined;

  const meta: MutableRouteMetadata = {};
  for (const c of contributions) {
    if (c.summary !== undefined) meta.summary = c.summary;
    if (c.description !== undefined) meta.description = c.description;
    if (c.deprecated !== undefined) meta.deprecated = c.deprecated;
    if (c.visibility !== undefined) meta.visibility = c.visibility;
    if (c.tags !== undefined) meta.tags = c.tags;
    if (c.trace !== undefined) meta.trace = c.trace;
    if (c.acceptQuery !== undefined) {
      const merged = meta.acceptQuery ? [...meta.acceptQuery] : [];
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
    if (c.request) meta.request = { ...meta.request, ...c.request };
    if (c.responses) meta.responses = { ...meta.responses, ...c.responses };
    if (c.responseDescriptions) {
      meta.responseDescriptions = { ...meta.responseDescriptions, ...c.responseDescriptions };
    }
    if (c.responseHeaders) {
      const mergedHeaders: Record<number, NonNullable<RouteMetadata['responseHeaders']>[number]> = {
        ...meta.responseHeaders,
      };
      for (const [codeKey, headerMap] of Object.entries(c.responseHeaders)) {
        const code = Number(codeKey);
        mergedHeaders[code] = { ...mergedHeaders[code], ...headerMap };
      }
      meta.responseHeaders = mergedHeaders;
    }
  }
  return meta;
}

export function readContribution(entry: RouteEntry): MetadataContribution | undefined {
  return (entry as Partial<RouteMetaMarker>)[ROUTE_METADATA];
}
