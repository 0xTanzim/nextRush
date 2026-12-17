import * as fsp from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { getCachedFileMetadata } from './metadata-cache';
import type { NodeContext, NormalizedStaticOptions, StatsLike } from './static.types';
import { isFresh, isScriptCapable, parseRange } from './utils';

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
      ctx.raw.res.removeHeader('Content-Length');
      ctx.raw.res.end();
      return;
    }
    ctx.status = 206;
    ctx.set('Content-Range', `bytes ${String(range.start)}-${String(range.end)}/${String(stat.size)}`);
    ctx.set('Content-Length', range.end - range.start + 1);
  }

  if (ctx.method === 'HEAD') {
    ctx.raw.res.end();
    return;
  }

  // Single fd prevents TOCTOU symlink swap after statSafe.
  const handle = await fsp.open(absolutePath, 'r');

  try {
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

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        cleanup();
        fn();
      }
    };

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        settle(() => {
          stream.destroy();
          if (!ctx.raw.res.headersSent) {
            ctx.status = 504;
            ctx.raw.res.end();
          }
          reject(new Error('Stream timeout'));
        });
      }, timeout);
    }

    stream.on('error', (err) => {
      settle(() => {
        if (!ctx.raw.res.headersSent) {
          ctx.status = 500;
          ctx.raw.res.end();
        }
        reject(err);
      });
    });

    stream.on('end', () => {
      settle(resolve);
    });

    ctx.raw.res.on('close', () => {
      if (!settled) {
        stream.destroy();
        settle(resolve);
      }
    });

    stream.pipe(ctx.raw.res);
  });
}
