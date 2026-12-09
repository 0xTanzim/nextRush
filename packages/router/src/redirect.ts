import type { Context, RouteHandler } from '@nextrush/types';

export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

export function compileRedirectTarget(to: string): string[] | undefined {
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

  return (ctx: Context) => {
    let targetPath = to;
    if (compiledParts) {
      const params = ctx.params;
      let result = compiledParts[0]!;
      for (let i = 1; i < compiledParts.length - 1; i += 2) {
        result += (params[compiledParts[i]!] ?? '') + compiledParts[i + 1]!;
      }
      targetPath = result;
    }

    ctx.status = status;
    ctx.set('Location', targetPath);
    ctx.body = '';
  };
}
