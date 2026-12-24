import type { Middleware, Next } from '@nextrush/types';
import { MIDDLEWARE_META, NEXTRUSH_ERROR_BRAND as ERROR_BRAND, SECURITY_AUDIT, type SecurityAuditVerdict } from '@nextrush/types';
import { join, resolve } from 'node:path';
import { sendFile } from './send-file';
import type { NodeContext, NodeMiddleware, NormalizedStaticOptions, StaticOptions } from './static.types';
import {
    isDotfileWithin,
    normalizePrefix,
    safeJoin,
    statSafe,
    stripPrefix,
} from './utils';

export type {
    DotfilesPolicy,
    NodeContext,
    NodeMiddleware,
    NormalizedStaticOptions,
    RangeResult,
    StaticContext,
    StaticOptions,
    StatsLike
} from './static.types';

export {
    generateETag,
    getMimeType,
    isDotfile,
    isFresh,
    isScriptCapable,
    normalizePrefix,
    parseRange,
    safeJoin,
    statSafe,
    stripPrefix
} from './utils';

export { sendFile } from './send-file';

const DEFAULT_OPTIONS: Omit<NormalizedStaticOptions, 'root'> = {
  prefix: '',
  index: 'index.html',
  fallthrough: false,
  redirect: true,
  maxAge: 0,
  immutable: false,
  cacheControlValue: '',
  dotfiles: 'ignore',
  extensions: [],
  etag: true,
  lastModified: true,
  acceptRanges: true,
  highWaterMark: 1048576,
  followSymlinks: false,
  xContentTypeOptions: true,
  untrusted: false,
  streamTimeout: 30000,
};



class StaticConfigError extends Error {
  readonly code: string;
  readonly status: number;
  readonly [ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'StaticConfigError';
    this.code = code;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

function normalizeOptions(options: StaticOptions): NormalizedStaticOptions {
  if (!options.root) {
    throw new StaticConfigError('STATIC_MISSING_ROOT', '[static] "root" option is required');
  }

  const root = resolve(options.root);
  const maxAge = Math.max(0, options.maxAge ?? 0);
  const immutable = options.immutable ?? DEFAULT_OPTIONS.immutable;

  const cacheControlValue =
    maxAge > 0
      ? ['public', `max-age=${String(maxAge)}`, ...(immutable ? ['immutable'] : [])].join(', ')
      : '';

  return {
    ...DEFAULT_OPTIONS,
    ...options,
    root,
    prefix: normalizePrefix(options.prefix),
    maxAge,
    immutable,
    cacheControlValue,
    streamTimeout: options.streamTimeout ?? DEFAULT_OPTIONS.streamTimeout,
  };
}

async function failOrNext(
  ctx: NodeContext,
  next: Next,
  status: number,
  message: string,
  fallthrough: boolean
): Promise<void> {
  if (fallthrough) {
    return next();
  }
  ctx.status = status;
  ctx.json({
    schema: 'nextrush.error.v1',
    error: status === 403 ? 'ForbiddenError' : 'NotFoundError',
    code: status === 403 ? 'FORBIDDEN' : 'NOT_FOUND',
    message,
    status,
  });
}

function hasDotDotSegment(value: string): boolean {
  for (const segment of value.split(/[\\/]/)) {
    if (segment === '..') return true;
  }
  return false;
}

function hasTraversalSegment(value: string): boolean {
  if (hasDotDotSegment(value)) return true;
  if (value.includes('%')) {
    let decoded = value;
    for (let pass = 0; pass < 3; pass++) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
      if (hasDotDotSegment(decoded)) return true;
    }
  }
  return false;
}

export function serveStatic(options: StaticOptions): Middleware {
  const opts = normalizeOptions(options);
  const { root, prefix, fallthrough, followSymlinks } = opts;

  const staticMiddleware: NodeMiddleware = async (ctx, next) => {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
      return next();
    }

    if (prefix) {
      if (ctx.path !== prefix && !ctx.path.startsWith(prefix + '/')) {
        return next();
      }
    }

    const urlPath = stripPrefix(ctx.path, prefix);

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(urlPath);
    } catch {
      return failOrNext(ctx, next, 400, 'Bad Request', fallthrough);
    }

    if (
      hasTraversalSegment(decodedPath) ||
      decodedPath.includes('\0') ||
      decodedPath.includes('//')
    ) {
      return failOrNext(ctx, next, 403, 'Forbidden', fallthrough);
    }

    const absolutePath = safeJoin(root, decodedPath);
    if (!absolutePath) {
      return failOrNext(ctx, next, 403, 'Forbidden', fallthrough);
    }

    let stat = await statSafe(absolutePath, followSymlinks, root);
    let finalPath = absolutePath;

    if (!stat && opts.extensions.length > 0) {
      for (const ext of opts.extensions) {
        const extPath = absolutePath + (ext.startsWith('.') ? ext : `.${ext}`);
        const extStat = await statSafe(extPath, followSymlinks, root);
        if (extStat?.isFile()) {
          stat = extStat;
          finalPath = extPath;
          break;
        }
      }
    }

    if (stat?.isDirectory()) {
      const requestUrl = typeof ctx.url === 'string' ? ctx.url : ctx.path;
      const queryIndex = requestUrl.indexOf('?');
      const requestPath = queryIndex === -1 ? requestUrl : requestUrl.slice(0, queryIndex);
      const search = queryIndex === -1 ? '' : requestUrl.slice(queryIndex);
      if (opts.redirect && !requestPath.endsWith('/')) {
        const location = ctx.path + '/' + search;
        if (
          !location.startsWith('/') ||
          location.startsWith('//') ||
          location.startsWith('/\\') ||
          location.includes('\r') ||
          location.includes('\n') ||
          location.includes('\0')
        ) {
          return failOrNext(ctx, next, 400, 'Bad Request', fallthrough);
        }
        ctx.status = 301;
        ctx.set('Location', location);
        const portable = ctx as {
          redirect?: (url: string, status?: number) => void;
          send?: (data: null) => void;
        };
        if (typeof portable.redirect === 'function') {
          portable.redirect(location, 301);
        } else if (typeof portable.send === 'function') {
          portable.send(null);
        } else {
          ctx.body = '';
        }
        return;
      }

      if (opts.index) {
        const indexPath = join(finalPath, opts.index);
        const indexStat = await statSafe(indexPath, followSymlinks, root);
        if (indexStat?.isFile()) {
          if (isDotfileWithin(root, indexPath) && opts.dotfiles !== 'allow') {
            return failOrNext(
              ctx,
              next,
              opts.dotfiles === 'deny' ? 403 : 404,
              opts.dotfiles === 'deny' ? 'Forbidden' : 'Not Found',
              fallthrough
            );
          }
          return sendFile(ctx, indexPath, indexStat, opts);
        }
      }

      return failOrNext(ctx, next, 403, 'Forbidden', fallthrough);
    }

    if (!stat?.isFile()) {
      return failOrNext(ctx, next, 404, 'Not Found', fallthrough);
    }

    if (isDotfileWithin(root, finalPath)) {
      if (opts.dotfiles === 'deny') {
        return failOrNext(ctx, next, 403, 'Forbidden', fallthrough);
      }
      if (opts.dotfiles === 'ignore') {
        return failOrNext(ctx, next, 404, 'Not Found', fallthrough);
      }
    }

    return sendFile(ctx, finalPath, stat, opts);
  };

  function auditVerdict(): SecurityAuditVerdict {
    if (opts.dotfiles === 'allow') {
      return {
        level: 'warn',
        message:
          `serveStatic({ root: '${root}', dotfiles: 'allow' }) serves dotfiles (.env, ` +
          '.git/, .htpasswd, …) if present under this root. Confirm the root never ' +
          "contains secrets, or switch to 'ignore'/'deny'.",
      };
    }
    return { level: 'ok' };
  }

  Object.defineProperty(staticMiddleware, SECURITY_AUDIT, {
    value: auditVerdict,
    enumerable: false,
  });

  Object.defineProperty(staticMiddleware, MIDDLEWARE_META, {
    value: { name: 'serveStatic', category: 'static' },
    enumerable: false,
    configurable: true,
  });

  return staticMiddleware as Middleware;
}

export const staticFiles = serveStatic;

export function createSendFile(options: Omit<StaticOptions, 'prefix'>) {
  const opts = normalizeOptions({ ...options, prefix: '' });
  const { followSymlinks, root } = opts;

  return async function send(ctx: NodeContext, relativePath: string): Promise<boolean> {
    const absolutePath = safeJoin(root, relativePath);
    if (!absolutePath) {
      return false;
    }

    const stat = await statSafe(absolutePath, followSymlinks, root);
    if (!stat?.isFile()) {
      return false;
    }

    if (isDotfileWithin(root, absolutePath) && opts.dotfiles !== 'allow') {
      return false;
    }

    await sendFile(ctx, absolutePath, stat, opts);
    return true;
  };
}
