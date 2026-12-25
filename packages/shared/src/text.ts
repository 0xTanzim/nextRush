export * from '@nextrush/http-codec/text';

export function isWildcardShadowing(earlierPattern: string, laterPattern: string): boolean {
  if (earlierPattern === laterPattern) return false;
  const starIdx = earlierPattern.indexOf('*');
  if (starIdx === -1) return false;
  const prefix = earlierPattern.slice(0, starIdx);
  return laterPattern.startsWith(prefix);
}

export function normalizeExplainPath(rawPath: string): string {
  const qIdx = rawPath.indexOf('?');
  const pathOnly = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
  if (pathOnly === '' || pathOnly === '/') return '/';
  const withSlash = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

export function matchExplainPattern(pattern: string, path: string): Record<string, string> | null {
  if ((pattern.length > 1 && pattern.endsWith('/')) !== (path.length > 1 && path.endsWith('/'))) {
    return null;
  }
  const pSegs = pattern.split('/').filter(Boolean);
  const uSegs = path.split('/').filter(Boolean);
  const params: Record<string, string> = {};
  for (let i = 0; i < pSegs.length; i++) {
    const p = pSegs[i];
    if (p === undefined) return null;
    const u = uSegs[i];
    if (u === undefined) return null;
    if (p === '*' || p.startsWith('*')) {
      Object.defineProperty(params, '*', {
        value: uSegs.slice(i).join('/'),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      return params;
    }
    if (p.startsWith(':')) {
      Object.defineProperty(params, p.slice(1), {
        value: u,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else if (p !== u) {
      return null;
    }
  }
  return pSegs.length === uSegs.length ? params : null;
}

export function matchesPatternCaseInsensitive(pattern: string, path: string): boolean {
  const pSegs = pattern.split('/').filter(Boolean);
  const uSegs = path.split('/').filter(Boolean);
  let hasCaseDiff = false;
  for (let i = 0; i < pSegs.length; i++) {
    const p = pSegs[i];
    if (p === undefined) return false;
    const u = uSegs[i];
    if (u === undefined) return false;
    if (p === '*' || p.startsWith('*')) return hasCaseDiff;
    if (p.startsWith(':')) continue;
    if (p.toLowerCase() !== u.toLowerCase()) return false;
    if (p !== u) hasCaseDiff = true;
  }
  return pSegs.length === uSegs.length && hasCaseDiff;
}
