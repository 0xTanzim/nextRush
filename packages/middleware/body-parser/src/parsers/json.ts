/**
 * @nextrush/body-parser - JSON Parser
 *
 * Parse JSON request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import {
  ALLOWED_JSON_KEYS,
  assertOptionKeys,
  DEFAULT_CONTENT_TYPES,
  DEFAULT_JSON_MAX_DEPTH,
  DEFAULT_LIMITS,
  markSkipOnBodyless,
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
const SAFE_PARSE_DEPTH_CHARS = 4000;

/**
 * Stage 1 SIMD bracket gate: counts `{` + `[` via native `indexOf` (memchr).
 * Returns `true` when total container-opening tokens `<= maxDepth`, proving no
 * nesting deeper than `maxDepth` exists (provided JSON is syntactically valid;
 * invalid syntax fails inside `JSON.parse()` with `INVALID_JSON`).
 */
function countBracketsSimdWithin(str: string, maxDepth: number): boolean {
  let count = 0;
  let pos = 0;
  while ((pos = str.indexOf('{', pos)) !== -1) {
    count += 1;
    if (count > maxDepth) return false;
    pos += 1;
  }
  pos = 0;
  while ((pos = str.indexOf('[', pos)) !== -1) {
    count += 1;
    if (count > maxDepth) return false;
    pos += 1;
  }
  return true;
}

/**
 * Stage 2 string-aware pre-parse depth shield: runs only when raw `{` + `[`
 * exceeds `maxDepth`, skipping string literals via SIMD `indexOf('"')` so deep
 * `[[[...` DoS payloads reject before `JSON.parse()` without penalizing
 * bracket-heavy strings or wide shallow arrays.
 */
function preScanTight(str: string, maxDepth: number): void {
  let depth = 0;
  const len = str.length;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c === 0x22) {
      let j = i + 1;
      const fastEnd = j + 16 < len ? j + 16 : len;
      let hit = -1;
      while (j < fastEnd) {
        const ch = str.charCodeAt(j);
        if (ch === 0x5c) {
          j += 2;
          continue;
        }
        if (ch === 0x22) {
          hit = j;
          break;
        }
        j += 1;
      }
      if (hit !== -1) {
        i = hit;
        continue;
      }
      let q = str.indexOf('"', i + 1);
      while (q !== -1) {
        let bs = q - 1;
        while (bs > i && str.charCodeAt(bs) === 0x5c) bs -= 1;
        if (((q - 1 - bs) & 1) === 0) break;
        q = str.indexOf('"', q + 1);
      }
      if (q === -1) return;
      i = q;
      continue;
    }
    if (c === 0x7b || c === 0x5b) {
      depth += 1;
      if (depth > maxDepth) {
        throw Errors.jsonDepthExceeded(depth, maxDepth);
      }
    } else if (c === 0x7d || c === 0x5d) {
      if (depth > 0) depth -= 1;
    }
  }
}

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
 * Post-parse JSON depth check retained solely for custom `reviver` functions
 * that can synthesize or reshape nested objects during parsing.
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

function hasForbiddenEscapedKey(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (typeof cur !== 'object' || cur === null) continue;
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i++) {
        const item = cur[i];
        if (typeof item === 'object' && item !== null) stack.push(item);
      }
      continue;
    }
    const keys = Object.keys(cur);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      const v = (cur as Record<string, unknown>)[k];
      if (typeof v === 'object' && v !== null) stack.push(v);
    }
  }
  return false;
}

function parseAndCheckJson(
  str: string,
  reviver: JsonOptions['reviver'],
  strict: boolean,
  maxDepth: number | undefined
): unknown {
  if (str.length === 0) {
    return undefined;
  }

  // Single-char backslash gate avoids scanning for `\u` and proto keys on clean JSON payloads.
  const bs = str.indexOf('\\');
  const hasEscapeOrProto =
    bs !== -1 &&
    str.indexOf('\\u', bs) !== -1 &&
    (str.includes('__proto__') ||
      str.includes('constructor') ||
      str.includes('prototype') ||
      str.includes('\\u00'));

  const checkDepth =
    maxDepth !== undefined && maxDepth < Infinity && str.length >= 2 * (maxDepth + 1);
  if (checkDepth && reviver === undefined && str.length > SAFE_PARSE_DEPTH_CHARS) {
    if (!countBracketsSimdWithin(str, maxDepth)) {
      preScanTight(str, maxDepth);
    }
  }

  let parsed: unknown;
  try {
    parsed = reviver !== undefined ? JSON.parse(str, reviver) : JSON.parse(str);
  } catch (err) {
    if (checkDepth && reviver === undefined && str.length <= SAFE_PARSE_DEPTH_CHARS) {
      preScanTight(str, maxDepth);
    }
    throw Errors.invalidJson((err as Error).message);
  }

  if (hasEscapeOrProto && typeof parsed === 'object' && parsed !== null && hasForbiddenEscapedKey(parsed)) {
    throw Errors.invalidJson('Forbidden prototype key in escaped JSON property');
  }

  if (strict && (typeof parsed !== 'object' || parsed === null)) {
    throw Errors.strictModeViolation();
  }

  if (
    checkDepth &&
    (reviver !== undefined || str.length <= SAFE_PARSE_DEPTH_CHARS) &&
    typeof parsed === 'object' &&
    parsed !== null
  ) {
    checkJsonDepth(parsed, maxDepth);
  }

  return parsed;
}

/**
 * The JSON parser's halves: middleware, eager single-hop deliver, and bare read.
 *
 * @internal
 */
export interface JsonParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
  readonly deliver: (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;
}

/**
 * Create the JSON parser's middleware and its read/deliver helpers.
 *
 * @internal
 */
export function createJsonParser(options: JsonOptions = {}): JsonParserParts {
  assertOptionKeys(options, ALLOWED_JSON_KEYS, 'json');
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

  if (typeof maxDepth !== 'number' || Number.isNaN(maxDepth) || maxDepth < 0) {
    throw new TypeError(
      `json(): invalid maxDepth ${String(maxDepth)}. Expected a non-negative number or Infinity.`
    );
  }

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.JSON);
  const types = Array.isArray(type) ? type : [type];

  // Optimize for default case (single 'application/json' type)
  const useSimpleCheck = types.length === 1 && types[0] === 'application/json';

  const needsBytes = rawBody || verify !== undefined;
  const parseBound = (str: string): unknown => parseAndCheckJson(str, reviver, strict, maxDepth);

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, parseBound);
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
      return parseAndCheckJson(bufferToString(buffer), reviver, strict, maxDepth);
    });
  };

  const deliver = (ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, (str) => {
        ctx.body = parseAndCheckJson(str, reviver, strict, maxDepth);
        return next ? next() : RESOLVED_PROMISE;
      });
    }

    return read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  };

  const middleware = markSkipOnBodyless(((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    const method = ctx.method;
    if (
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      method === 'TRACE' ||
      hasResolvedBody(ctx)
    ) {
      return next ? next() : RESOLVED_PROMISE;
    }
    const contentType =
      ctx.get !== undefined ? ctx.get('content-type') : readHeader(ctx, 'content-type');
    const isMatch = useSimpleCheck
      ? contentType === 'application/json' ||
        contentType === 'application/json; charset=utf-8' ||
        isJsonContentType(contentType)
      : matchContentType(contentType, types);
    if (!isMatch) {
      return next ? next() : RESOLVED_PROMISE;
    }

    // Lazy mode installs the reader and continues synchronously (RFC-047).
    if (lazy) {
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    return deliver(ctx, next);
  }) as unknown as Middleware);

  return { middleware, read, deliver };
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
