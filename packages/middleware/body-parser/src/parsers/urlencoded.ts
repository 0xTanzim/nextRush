/**
 * @nextrush/body-parser - URL-Encoded Parser
 *
 * Parse URL-encoded request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import {
  DEFAULT_CONTENT_TYPES,
  DEFAULT_LIMITS,
  DEFAULT_PARAMETER_LIMITS,
  isBodylessMethod,
} from '../constants.js';
import { Errors } from '../errors.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, UrlEncodedOptions } from '../types.js';
import { bufferToString, toRawBody } from '../utils/buffer.js';
import { matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { parseUrlEncoded } from '../utils/url-decode.js';
import { readBody, readBodyText } from './reader.js';

/**
 * The URL-encoded parser's two halves: the middleware and the bare read.
 *
 * @internal
 *
 * @remarks
 * Not exported from the package entry point.
 */
export interface UrlEncodedParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
}

/**
 * Create the URL-encoded parser's middleware and its read function.
 *
 * @internal
 */
export function createUrlEncodedParser(options: UrlEncodedOptions = {}): UrlEncodedParserParts {
  const {
    limit = DEFAULT_LIMITS.URLENCODED,
    type = DEFAULT_CONTENT_TYPES.URLENCODED,
    rawBody = false,
    extended = true,
    parameterLimit = DEFAULT_PARAMETER_LIMITS.MAX_PARAMS,
    depth = DEFAULT_PARAMETER_LIMITS.MAX_DEPTH,
    verify,
    lazy = false,
  } = options;

  // Pre-compute configuration
  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.URLENCODED);
  const types = Array.isArray(type) ? type : [type];

  const parseEncodedString = (str: string) => {
    if (str.length === 0) return {};
    try {
      return parseUrlEncoded(str, extended, parameterLimit, depth);
    } catch (err) {
      if (err instanceof Error && err.name === 'BodyParserError') {
        throw err;
      }
      throw Errors.invalidUrlEncoded((err as Error).message);
    }
  };

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    if (!rawBody && verify === undefined) {
      return readBodyText(ctx, limitBytes).then(parseEncodedString);
    }

    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (rawBody) {
        ctx.rawBody = toRawBody(buffer);
      }
      if (buffer.length === 0) {
        return {};
      }
      if (verify) {
        await verify(ctx, toRawBody(buffer), 'utf-8');
      }
      return parseEncodedString(bufferToString(buffer));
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
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    return read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  }) as unknown as Middleware;

  return { middleware, read };
}

/**
 * Create URL-encoded body parser middleware.
 *
 * Parses incoming requests with `application/x-www-form-urlencoded`
 * content type and sets `ctx.body` to the parsed object.
 *
 * @param options - Parser configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { urlencoded } from '@nextrush/body-parser';
 *
 * const app = createApp();
 *
 * // Parse URL-encoded bodies
 * app.use(urlencoded());
 *
 * // With extended parsing for nested objects
 * app.use(urlencoded({
 *   extended: true,
 *   limit: '100kb',
 *   depth: 5,
 * }));
 *
 * app.post('/login', async (ctx) => {
 *   const { username, password } = ctx.body;
 * });
 * ```
 */
export function urlencoded(options: UrlEncodedOptions = {}): Middleware {
  return createUrlEncodedParser(options).middleware;
}
