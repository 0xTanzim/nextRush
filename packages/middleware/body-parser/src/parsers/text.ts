/**
 * @nextrush/body-parser - Text Parser
 *
 * Parse plain text request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import {
  ALLOWED_TEXT_KEYS,
  assertOptionKeys,
  DEFAULT_CONTENT_TYPES,
  DEFAULT_LIMITS,
  isBodylessMethod,
  markSkipOnBodyless,
} from '../constants.js';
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
import { readBody, readBodyText, readBodyTextMapped } from './reader.js';

/**
 * The text parser's halves: middleware, single-hop deliver, and bare read.
 *
 * @internal
 */
export interface TextParserParts {
  readonly middleware: Middleware;
  readonly read: (
    ctx: BodyParserContext,
    contentType: string | undefined
  ) => Promise<unknown>;
  readonly deliver: (
    ctx: BodyParserContext,
    contentType: string | undefined,
    next?: () => Promise<void>
  ) => Promise<void>;
}

/**
 * Create the text parser's middleware and its read/deliver helpers.
 *
 * @internal
 */
export function createTextParser(options: TextOptions = {}): TextParserParts {
  assertOptionKeys(options, ALLOWED_TEXT_KEYS, 'text');
  const {
    limit = DEFAULT_LIMITS.TEXT,
    type = DEFAULT_CONTENT_TYPES.TEXT,
    rawBody = false,
    defaultCharset = 'utf-8',
    verify,
    lazy = false,
  } = options;

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.TEXT);
  const types = Array.isArray(type) ? type : [type];
  const needsBytes = rawBody || verify !== undefined;

  const resolveEncoding = (contentType: string | undefined): string =>
    normalizeCharset(extractCharset(contentType) ?? defaultCharset, 'utf-8');

  const readWithEncoding = (ctx: BodyParserContext, encoding: string): Promise<unknown> => {
    if (!needsBytes && encoding === 'utf-8') {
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

  const read = (ctx: BodyParserContext, contentType: string | undefined): Promise<unknown> =>
    readWithEncoding(ctx, resolveEncoding(contentType));

  const deliver = (
    ctx: BodyParserContext,
    contentType: string | undefined,
    next?: () => Promise<void>
  ): Promise<void> => {
    const encoding = resolveEncoding(contentType);
    if (!needsBytes && encoding === 'utf-8') {
      return readBodyTextMapped(ctx, limitBytes, (str) => {
        ctx.body = str;
        return next ? next() : RESOLVED_PROMISE;
      });
    }

    return readWithEncoding(ctx, encoding).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  };

  const middleware = markSkipOnBodyless(((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    if (isBodylessMethod(ctx.method) || hasResolvedBody(ctx)) {
      return next ? next() : RESOLVED_PROMISE;
    }
    const contentType =
      ctx.get !== undefined ? ctx.get('content-type') : readHeader(ctx, 'content-type');
    if (!matchContentType(contentType, types)) {
      return next ? next() : RESOLVED_PROMISE;
    }

    if (lazy) {
      installLazyReader(ctx, () => read(ctx, contentType));
      return next ? next() : RESOLVED_PROMISE;
    }

    return deliver(ctx, contentType, next);
  }) as unknown as Middleware);

  return { middleware, read, deliver };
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
