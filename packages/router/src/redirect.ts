import type { Context, RouteHandler } from '@nextrush/types';
import { RouterError } from './errors';

export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

function hasUnsafeControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 92) {
      return true;
    }
  }
  return false;
}

function isSafeRelativeTarget(value: string): boolean {
  if (value.length === 0 || value.charCodeAt(0) !== 47) return false;
  if (value.length > 1 && value.charCodeAt(1) === 47) return false;
  return !hasUnsafeControlOrBackslash(value);
}

function isSafeStaticAbsoluteUrl(value: string): boolean {
  if (value.length === 0 || value.trim() !== value || hasUnsafeControlOrBackslash(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function hasUnsafeSchemeOrProtocol(value: string): boolean {
  if (value.startsWith('//')) return true;
  const colonIdx = value.indexOf(':');
  if (colonIdx === -1) return false;
  if (value.includes('://', colonIdx)) return true;
  const lower = value.toLowerCase();
  return (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  );
}

function isSafeRedirectParam(value: string): boolean {
  return !hasUnsafeControlOrBackslash(value) && !hasUnsafeSchemeOrProtocol(value);
}

function throwUnsafeRedirect(reason: string): never {
  throw new RouterError(`Unsafe redirect target rejected: ${reason}`, {
    code: 'NR_RTR_UNSAFE_REDIRECT',
    status: 400,
    expose: true,
    fix: 'Use a relative path starting with a single "/" (not "//" or "/\\"), or an explicit static http(s):// URL without untrusted parameters.',
    details: { reason },
  });
}

function compileRedirectTarget(to: string): string[] | undefined {
  const parts: string[] = [];
  let pos = 0;
  let found = false;

  while (pos < to.length) {
    let idx = -1;
    for (let i = pos; i < to.length; i++) {
      if (to[i] === ':' && (i === 0 || to[i - 1] === '/') && i + 1 < to.length && to[i + 1] !== '/') {
        idx = i;
        break;
      }
    }
    if (idx === -1) break;

    found = true;
    parts.push(to.slice(pos, idx));
    const end = to.indexOf('/', idx + 1);
    if (end === -1) {
      parts.push(to.slice(idx + 1));
      pos = to.length;
    } else {
      parts.push(to.slice(idx + 1, end));
      pos = end;
    }
  }

  if (found) {
    parts.push(to.slice(pos));
    return parts;
  }
  return undefined;
}

export function createRedirectHandler(to: string, status: RedirectStatus): RouteHandler {
  const compiledParts = compileRedirectTarget(to);
  if (compiledParts === undefined) {
    if (!isSafeRelativeTarget(to) && !isSafeStaticAbsoluteUrl(to)) {
      throwUnsafeRedirect('target must be a single-slash relative path or a static http(s) URL');
    }
  } else if (!isSafeRelativeTarget(to)) {
    throwUnsafeRedirect('parameterized redirect templates must be relative paths starting with a single "/"');
  }

  return (ctx: Context) => {
    let targetPath = to;
    if (compiledParts) {
      const params = ctx.params;
      let result = compiledParts[0]!;
      for (let i = 1; i < compiledParts.length - 1; i += 2) {
        const key = compiledParts[i]!;
        const value = Object.hasOwn(params, key) ? params[key]! : '';
        if (!isSafeRedirectParam(value)) {
          throwUnsafeRedirect(`parameter "${key}" contains disallowed characters or URL scheme`);
        }
        result += value + compiledParts[i + 1]!;
      }
      if (!isSafeRelativeTarget(result)) {
        throwUnsafeRedirect('expanded target must remain a single-slash relative path');
      }
      targetPath = result;
    }

    ctx.status = status;
    ctx.set('Location', targetPath);
    ctx.body = '';
  };
}
