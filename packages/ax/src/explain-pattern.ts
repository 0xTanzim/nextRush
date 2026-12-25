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
