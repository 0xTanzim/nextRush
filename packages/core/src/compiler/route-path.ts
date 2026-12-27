export interface RouteNormalizeOptions {
  readonly caseSensitive: boolean;
  readonly strict: boolean;
}

export function normalizeRoutePattern(
  pattern: string,
  options: RouteNormalizeOptions,
): string {
  let normalized = options.caseSensitive ? pattern : pattern.toLowerCase();
  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }
  if (!options.strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function routeIdentityKey(
  method: string,
  pattern: string,
  options: RouteNormalizeOptions,
): string {
  return `${method.toUpperCase()} ${normalizeRoutePattern(pattern, options)}`;
}

export function normalizeRouteParityKey(
  pattern: string,
  options: RouteNormalizeOptions,
): string {
  const normalized = normalizeRoutePattern(pattern, options);
  const segments = normalized.split('/');
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (!seg.startsWith(':')) continue;
    const lt = seg.indexOf('<');
    segments[i] = lt === -1 ? ':' : `:${seg.slice(lt)}`;
  }
  return segments.join('/');
}
