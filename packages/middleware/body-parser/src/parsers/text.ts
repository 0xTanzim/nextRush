/**
 * @nextrush/body-parser - Text Parser
 *
 * Parse plain text request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import { DEFAULT_CONTENT_TYPES, DEFAULT_LIMITS, isBodylessMethod } from '../constants.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, TextOptions } from '../types.js';
import { bufferToString, toRawBody } from '../utils/buffer.js';
import {
  extractCharset,
  matchContentType,
  normalizeCharset,
} from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { readBody, readBodyText } from './reader.js';

/**
 * The text parser's two halves: the middleware and the bare read.
 *
 * @internal
 *
 * @remarks
 * `read` takes the already-read `Content-Type` so neither mode pays a second
 * header lookup: the charset it carries decides the decoder. Not exported from
 * the package entry point.
 */
export interface TextParserParts {
  readonly middleware: Middleware;
  readonly read: (
    ctx: BodyParserContext,
    contentType: string | undefined
  ) => Promise<unknown>;
}

/**
 * Create the text parser's middleware and its read function.
 *
 * @internal
 */
export function createTextParser(options: TextOptions = {}): TextParserParts {
  const {
    limit = DEFAULT_LIMITS.TEXT,
    type = DEFAULT_CONTENT_TYPES.TEXT,
    rawBody = false,
    defaultCharset = 'utf-8',
    verify,
    lazy = false,
  } = options;

  // Pre-compute configuration
  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.TEXT);
  const types = Array.isArray(type) ? type : [type];

  const read = (
    ctx: BodyParserContext,
    contentType: string | undefined
  ): Promise<unknown> => {
    const rawCharset = extractCharset(contentType) ?? defaultCharset;
    const encoding = normalizeCharset(rawCharset, 'utf-8');

    if (!rawBody && verify === undefined && encoding === 'utf-8') {
      return readBodyText(ctx, limitBytes);
    }

    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (rawBody) {
        ctx.rawBody = toRawBody(buffer);
      }
      if (buffer.length === 0) {
        return '';
      }
      if (verify) {
        await verify(ctx, toRawBody(buffer), encoding);
      }
      return bufferToString(buffer, encoding);
    });
  };

  const middleware = ((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    if (isBodylessMethod(ctx.method) || hasResolvedBody(ctx)) {
      return next ? next() : RESOLVED_PROMISE;
    }
    const contentType = readHeader(ctx, 'content-type');
    if (!matchContentType(contentType, types)) {
      return next ? next() : RESOLVED_PROMISE;
    }

    if (lazy) {
      installLazyReader(ctx, () => read(ctx, contentType));
      return next ? next() : RESOLVED_PROMISE;
    }

    return read(ctx, contentType).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  }) as unknown as Middleware;

  return { middleware, read };
}

/**
 * Create text body parser middleware.
 *
 * Parses incoming requests with `text/*` content type
 * and sets `ctx.body` to the parsed string.
 *
 * @param options - Parser configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { text } from '@nextrush/body-parser';
 *
 * const app = createApp();
 *
 * // Parse plain text
 * app.use(text());
 *
 * // Parse with custom types
 * app.use(text({
 *   type: ['text/plain', 'text/html', 'text/xml'],
 *   limit: '5mb',
 * }));
 *
 * app.post('/webhook', async (ctx) => {
 *   const payload = ctx.body; // string
 * });
 * ```
 */
export function text(options: TextOptions = {}): Middleware {
  return createTextParser(options).middleware;
}
