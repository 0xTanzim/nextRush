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
