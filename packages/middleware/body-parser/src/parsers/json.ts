/**
 * @nextrush/body-parser - JSON Parser
 *
 * Parse JSON request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import {
  DEFAULT_CONTENT_TYPES,
  DEFAULT_JSON_MAX_DEPTH,
  DEFAULT_LIMITS,
  isBodylessMethod,
} from '../constants.js';
import { Errors } from '../errors.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, JsonOptions } from '../types.js';
import { bufferToString, toRawBody } from '../utils/buffer.js';
import { isJsonContentType, matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { readBody, readBodyTextMapped } from './reader.js';

const DEPTH_RECURSION_CAP = 128;

function checkJsonDepthIterative(value: unknown, startDepth: number, maxDepth: number): void {
  const values: unknown[] = [value];
  const depths: number[] = [startDepth];

  while (values.length > 0) {
    const val = values.pop();
    const depth = depths.pop() ?? startDepth;
    if (depth > maxDepth) {
      throw Errors.jsonDepthExceeded(depth, maxDepth);
    }

    if (Array.isArray(val)) {
      for (const child of val) {
        if (typeof child === 'object' && child !== null) {
          values.push(child);
          depths.push(depth + 1);
        }
      }
    } else if (typeof val === 'object' && val !== null) {
      const rec = val as Record<string, unknown>;
      for (const key in rec) {
        const child = rec[key];
        if (typeof child === 'object' && child !== null) {
          values.push(child);
          depths.push(depth + 1);
        }
      }
    }
  }
}

/**
 * JSON depth checker using stack recursion for shallow payloads (0 temporary arrays)
 * with explicit stack fallback above {@link DEPTH_RECURSION_CAP}.
 */
function checkJsonDepth(value: unknown, maxDepth: number, depth = 1): void {
  if (depth > maxDepth) {
    throw Errors.jsonDepthExceeded(depth, maxDepth);
  }
  if (depth > DEPTH_RECURSION_CAP) {
    checkJsonDepthIterative(value, depth, maxDepth);
    return;
  }

  if (Array.isArray(value)) {
    for (const child of value) {
      if (typeof child === 'object' && child !== null) {
        checkJsonDepth(child, maxDepth, depth + 1);
      }
    }
  } else if (typeof value === 'object' && value !== null) {
    const rec = value as Record<string, unknown>;
    for (const key in rec) {
      const child = rec[key];
      if (typeof child === 'object' && child !== null) {
        checkJsonDepth(child, maxDepth, depth + 1);
      }
    }
  }
}

function parseAndCheckJson(
  str: string,
  reviver: JsonOptions['reviver'],
  strict: boolean,
  maxDepth: number | undefined,
  depthCheckBytes: number
): unknown {
  if (str.length === 0) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = reviver !== undefined ? JSON.parse(str, reviver) : JSON.parse(str);
  } catch (err) {
    throw Errors.invalidJson((err as Error).message);
  }

  if (strict && (typeof parsed !== 'object' || parsed === null)) {
    throw Errors.strictModeViolation();
  }

  if (
    maxDepth !== undefined &&
    typeof parsed === 'object' &&
    parsed !== null &&
    depthCheckBytes >= 2 * (maxDepth + 1)
  ) {
    checkJsonDepth(parsed, maxDepth);
  }

  return parsed;
}

/**
 * The JSON parser's two halves: the middleware and the bare read.
 *
 * @internal
 *
 * @remarks
 * `read` is the eager parser's whole body without detection, assignment or
 * `next()`, so the combined parser and the lazy reader share one implementation
 * of the byte limit, `verify`, decoding, `strict` and the depth guard. Not
 * exported from the package entry point.
 */
export interface JsonParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
}

/**
 * Create the JSON parser's middleware and its read function.
 *
 * @internal
 */
export function createJsonParser(options: JsonOptions = {}): JsonParserParts {
  const {
    limit = DEFAULT_LIMITS.JSON,
    reviver,
    type = DEFAULT_CONTENT_TYPES.JSON,
    rawBody = false,
    strict = true,
    verify,
    maxDepth = DEFAULT_JSON_MAX_DEPTH,
    lazy = false,
  } = options;

  // Pre-compute configuration
  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.JSON);
  const types = Array.isArray(type) ? type : [type];

  // Optimize for default case (single 'application/json' type)
  const useSimpleCheck = types.length === 1 && types[0] === 'application/json';

  const needsBytes = rawBody || verify !== undefined;

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, (str) =>
        parseAndCheckJson(str, reviver, strict, maxDepth, str.length * 3)
      );
    }

    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (rawBody) {
        ctx.rawBody = toRawBody(buffer);
      }
      if (buffer.length === 0) {
        return undefined;
      }
      if (verify) {
        await verify(ctx, toRawBody(buffer), 'utf-8');
      }
      return parseAndCheckJson(
        bufferToString(buffer),
        reviver,
        strict,
        maxDepth,
        buffer.length
      );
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
    const isMatch = useSimpleCheck
      ? isJsonContentType(contentType)
      : matchContentType(contentType, types);
    if (!isMatch) {
      return next ? next() : RESOLVED_PROMISE;
    }

    // Lazy mode installs the reader and continues synchronously; the read
    // happens only if the application asks for the body (RFC-047).
    if (lazy) {
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, (str) => {
        ctx.body = parseAndCheckJson(str, reviver, strict, maxDepth, str.length * 3);
        return next ? next() : RESOLVED_PROMISE;
      });
    }

    return read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  }) as unknown as Middleware;

  return { middleware, read };
}

/**
 * Create JSON body parser middleware.
 *
 * Parses incoming requests with JSON payloads and sets `ctx.body`
 * to the parsed JSON object.
 *
 * @param options - Parser configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { json } from '@nextrush/body-parser';
 *
 * const app = createApp();
 *
 * // Parse JSON bodies up to 1MB
 * app.use(json());
 *
 * // Custom configuration
 * app.use(json({
 *   limit: '5mb',
 *   strict: true,
 *   rawBody: true,
 * }));
 *
 * app.post('/api/users', async (ctx) => {
 *   console.log(ctx.body); // Parsed JSON object
 * });
 * ```
 */
export function json(options: JsonOptions = {}): Middleware {
  return createJsonParser(options).middleware;
}
