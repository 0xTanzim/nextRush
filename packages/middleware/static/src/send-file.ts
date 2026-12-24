import * as fsp from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { REMOVE_RESPONSE_HEADER_KEY } from '@nextrush/types/symbols';
import { getCachedFileMetadata } from './metadata-cache';
import type { NodeContext, NormalizedStaticOptions, StatsLike } from './static.types';
import { isFresh, isScriptCapable, parseRange } from './utils';

interface RemovableHeaders {
  [REMOVE_RESPONSE_HEADER_KEY]?: (field: string) => void;
}

class StaticFileChangedError extends Error {
  readonly code = 'NR_STATIC_FILE_CHANGED';
  readonly status = 404;
  readonly fix = 'Retry the request for the updated static asset.';
  constructor() {
    super('Static file changed before it could be opened');
    this.name = 'StaticFileChangedError';
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.name,
      message: this.message,
      code: this.code,
      status: this.status,
    };
  }
}

function removeStagedHeader(ctx: NodeContext, field: string): void {
  const removable = ctx as NodeContext & RemovableHeaders;
  removable[REMOVE_RESPONSE_HEADER_KEY]?.(field);
}

function setFileHeaders(
  ctx: NodeContext,
  absolutePath: string,
  stat: StatsLike,
  options: NormalizedStaticOptions
): string {
  const cached = getCachedFileMetadata(absolutePath, stat);

  const neutralize = options.untrusted && isScriptCapable(absolutePath);
  const mimeType = neutralize ? 'application/octet-stream' : cached.mimeType;
  ctx.set('Content-Type', mimeType);

  if (options.untrusted) {
    ctx.set('Content-Disposition', 'attachment');
    ctx.set('Content-Security-Policy', "sandbox; default-src 'none'");
  }

  if (options.xContentTypeOptions) {
    ctx.set('X-Content-Type-Options', 'nosniff');
  }

  ctx.set('Content-Length', stat.size);

  if (options.lastModified) {
    ctx.set('Last-Modified', cached.lastModifiedString);
  }

  let etag = '';
  if (options.etag) {
    etag = cached.etag;
    ctx.set('ETag', etag);
  }

  if (options.acceptRanges) {
    ctx.set('Accept-Ranges', 'bytes');
  }

  if (options.cacheControlValue) {
    ctx.set('Cache-Control', options.cacheControlValue);
  }

  if (options.setHeaders) {
    options.setHeaders(ctx, absolutePath, stat);
  }

  return etag;
}

export async function sendFile(
  ctx: NodeContext,
  absolutePath: string,
  stat: StatsLike,
  options: NormalizedStaticOptions
): Promise<void> {
  const etag = setFileHeaders(ctx, absolutePath, stat, options);

  if (options.etag || options.lastModified) {
    if (isFresh(ctx, stat, etag)) {
      ctx.status = 304;
      ctx.send(null);
      return;
    }
  }

  const rangeHeader = ctx.headers.range;
  let range: { start: number; end: number } | null | undefined;
  if (options.acceptRanges && typeof rangeHeader === 'string') {
    range = parseRange(rangeHeader, stat.size);
    if (!range) {
      ctx.status = 416;
      ctx.set('Content-Range', `bytes */${String(stat.size)}`);
      removeStagedHeader(ctx, 'Content-Length');
      ctx.send(null);
      return;
    }
    ctx.status = 206;
    ctx.set('Content-Range', `bytes ${String(range.start)}-${String(range.end)}/${String(stat.size)}`);
    ctx.set('Content-Length', range.end - range.start + 1);
  }

  if (ctx.method === 'HEAD') {
    ctx.send(null);
    ctx.set('Content-Length', range ? range.end - range.start + 1 : stat.size);
    return;
  }

  const noFollow = options.followSymlinks ? 0 : fsConstants.O_NOFOLLOW;
  const handle = await fsp.open(absolutePath, fsConstants.O_RDONLY | noFollow);

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile() ||
      ('ino' in stat && openedStat.ino !== stat.ino) ||
      ('dev' in stat && openedStat.dev !== stat.dev)) {
      throw new StaticFileChangedError();
    }

    if (range !== undefined && range !== null) {
      const stream = handle.createReadStream({ start: range.start, end: range.end });
      await streamToResponse(ctx, stream, options.streamTimeout);
      return;
    }

    if (stat.size <= options.highWaterMark) {
      const content = await handle.readFile();

      if (content.length !== stat.size) {
        ctx.set('Content-Length', content.length);
      }

      ctx.send(content);
      return;
    }

    const stream = handle.createReadStream();
    await streamToResponse(ctx, stream, options.streamTimeout);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function streamToResponse(
  ctx: NodeContext,
  stream: ReturnType<FileHandle['createReadStream']>,
  timeout: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    let closeListener: (() => void) | undefined;

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      if (closeListener !== undefined) {
        ctx.raw.res.removeListener('close', closeListener);
        closeListener = undefined;
      }
    };

    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        cleanup();
        fn();
      }
    };

    const endWithError = (status: number) => {
      if (!ctx.raw.res.headersSent) {
        ctx.status = status;
        ctx.raw.res.statusCode = status;
        removeStagedHeader(ctx, 'Content-Length');
        ctx.raw.res.removeHeader('content-length');
        ctx.raw.res.end();
      }
    };

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        settle(() => {
          endWithError(504);
          stream.destroy();
          reject(new Error('Stream timeout'));
        });
      }, timeout);
    }

    stream.on('error', (err) => {
      settle(() => {
        endWithError(500);
        reject(err);
      });
    });

    stream.on('end', () => {
      settle(resolve);
    });

    closeListener = () => {
      if (!settled) {
        stream.destroy();
        settle(resolve);
      }
    };
    ctx.raw.res.on('close', closeListener);

    ctx.send(stream);
  });
}
