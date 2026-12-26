import { DISPATCH_SETTLED_SYNC } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteMatch,
  Context,
  DispatchMarkerCarrier,
  HttpMethod,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { hasUnsafeDotSeg } from './router-options';

export function resolveMatchOnly(
  method: HttpMethod,
  rawPath: string,
  matcher: CompiledMatcher,
  caseSensitive = false
): { rejected: boolean; canonicalPath: string; hit: CompiledRouteMatch | null } {
  if (hasUnsafeDotSeg(rawPath)) {
    return { rejected: true, canonicalPath: rawPath, hit: null };
  }
  const collapsed = rawPath.includes('//') ? rawPath.replace(/\/{2,}/g, '/') || '/' : rawPath || '/';
  const directHit = matcher.match(method, collapsed);
  if (directHit !== null) {
    return { rejected: false, canonicalPath: collapsed, hit: directHit };
  }
  if (!caseSensitive) {
    const lowered = collapsed.toLowerCase();
    if (lowered !== collapsed) {
      const lowerHit = matcher.match(method, lowered);
      if (lowerHit !== null) {
        return { rejected: false, canonicalPath: lowered, hit: lowerHit };
      }
    }
  }
  return { rejected: false, canonicalPath: collapsed, hit: null };
}

export function markDotSegmentReject(ctx: Context): Promise<void> {
  ctx.status = 400;
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED_PROMISE;
}

export function publishPathFallback(
  ctx: Context,
  caseSensitive: boolean,
  strict: boolean
): boolean {
  const raw = ctx.path;
  if (typeof raw !== 'string') return true;
  const queryIdx = raw.indexOf('?');
  const pathOnly = queryIdx === -1 ? raw : raw.slice(0, queryIdx);
  if (ctx.originalPath === undefined || ctx.originalPath === ctx.path) {
    (ctx as { originalPath: string }).originalPath = raw;
  }
  if (hasUnsafeDotSeg(pathOnly)) {
    return false;
  }
  let next = pathOnly.includes('//') ? pathOnly.replace(/\/{2,}/g, '/') || '/' : pathOnly || '/';
  const valueNext = next;
  if (!caseSensitive) {
    const lowered = next.toLowerCase();
    if (lowered !== next) {
      next = lowered;
    }
  }
  if (!strict && next.length > 1 && next.charCodeAt(next.length - 1) === 0x2f) {
    next = next.slice(0, -1);
  }
  {
    const carrier = ctx as Context & { _canonicalValuePath?: string; _canonicalForPath?: string };
    if (valueNext !== next) {
      carrier._canonicalValuePath = valueNext;
      carrier._canonicalForPath = next;
    } else {
      carrier._canonicalValuePath = undefined;
      carrier._canonicalForPath = undefined;
    }
  }
  if (ctx.path !== next) {
    (ctx as { path: string }).path = next;
  }
  return true;
}
