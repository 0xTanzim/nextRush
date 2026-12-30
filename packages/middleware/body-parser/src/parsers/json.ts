import { scanJsonDepthAndEscape } from '@nextrush/http-codec/json';
import { hasForbiddenProtoKeyDeep } from '@nextrush/http-codec/metadata';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { JSON_FAST_STAGE_KEY, StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';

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
import { createDeliver } from './deliver.js';
import { mapBodyReadError, readBody, readBodyTextMapped } from './reader.js';

const DEPTH_RECURSION_CAP = 128;
const POST_PARSE_MAX_LEN = 131072;
const POST_PARSE_BOMB_GUARD_LEN = 4096;

function checkParsedDepthAndProtoIterative(
  value: unknown,
  startDepth: number,
  maxDepth: number
): void {
  const values: unknown[] = [value];
  const depths: number[] = [startDepth];

  while (values.length > 0) {
    const val = values.pop();
    const depth = depths.pop() ?? startDepth;
    if (depth > maxDepth) {
      throw Errors.jsonDepthExceeded(depth, maxDepth);
    }

    if (Array.isArray(val)) {
      const nextDepth = depth + 1;
      for (let i = 0, len = val.length; i < len; i++) {
        const child: unknown = val[i];
        if (typeof child === 'object' && child !== null) {
          values.push(child);
          depths.push(nextDepth);
        }
      }
    } else if (typeof val === 'object' && val !== null) {
      const rec = val as Record<string, unknown>;
      const nextDepth = depth + 1;
      for (const key in rec) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          throw Errors.invalidJson('Forbidden prototype key in escaped JSON property');
        }
        const child = rec[key];
        if (typeof child === 'object' && child !== null) {
          values.push(child);
          depths.push(nextDepth);
        }
      }
    }
  }
}

function checkParsedDepthAndProto(value: unknown, maxDepth: number, depth: number): void {
  if (depth > maxDepth) {
    throw Errors.jsonDepthExceeded(depth, maxDepth);
  }
  if (depth > DEPTH_RECURSION_CAP) {
    checkParsedDepthAndProtoIterative(value, depth, maxDepth);
    return;
  }

  const nextDepth = depth + 1;
  if (Array.isArray(value)) {
    for (let i = 0, len = value.length; i < len; i++) {
      const child: unknown = value[i];
      if (typeof child === 'object' && child !== null) {
        checkParsedDepthAndProto(child, maxDepth, nextDepth);
      }
    }
  } else {
    const rec = value as Record<string, unknown>;
    for (const key in rec) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw Errors.invalidJson('Forbidden prototype key in escaped JSON property');
      }
      const child = rec[key];
      if (typeof child === 'object' && child !== null) {
        checkParsedDepthAndProto(child, maxDepth, nextDepth);
      }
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
  maxDepth: number | undefined
): unknown {
  if (str.length === 0) {
    return undefined;
  }

  if (
    reviver === undefined &&
    str.length <= POST_PARSE_MAX_LEN &&
    (str.length <= POST_PARSE_BOMB_GUARD_LEN || !str.includes('[[[[[[[['))
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(str);
    } catch (err) {
      if (maxDepth !== undefined && maxDepth < Infinity && str.length > maxDepth) {
        const scan = scanJsonDepthAndEscape(str, maxDepth);
        if (scan.depthExceeded) {
          throw Errors.jsonDepthExceeded(scan.maxDepthSeen, maxDepth);
        }
      }
      throw Errors.invalidJson((err as Error).message);
    }
    if (typeof parsed === 'object' && parsed !== null) {
      checkParsedDepthAndProto(parsed, maxDepth ?? Infinity, 1);
    } else if (strict) {
      throw Errors.strictModeViolation();
    }
    return parsed;
  }

  const checkDepth =
    maxDepth !== undefined && maxDepth < Infinity && str.length >= 2 * (maxDepth + 1);
  let hasProtoRisk: boolean;
  if (checkDepth) {
    const scan = scanJsonDepthAndEscape(str, maxDepth);
    if (reviver === undefined && scan.depthExceeded) {
      throw Errors.jsonDepthExceeded(scan.maxDepthSeen, maxDepth);
    }
    hasProtoRisk = scan.hasProtoRisk;
  } else {
    hasProtoRisk =
      str.includes('\\u00') ||
      str.includes('__proto__') ||
      str.includes('constructor') ||
      str.includes('prototype');
  }

  let parsed: unknown;
  try {
    parsed = reviver !== undefined ? JSON.parse(str, reviver) : JSON.parse(str);
  } catch (err) {
    throw Errors.invalidJson((err as Error).message);
  }

  if (hasProtoRisk && typeof parsed === 'object' && parsed !== null && hasForbiddenProtoKeyDeep(parsed)) {
    throw Errors.invalidJson('Forbidden prototype key in escaped JSON property');
  }

  if (strict && (typeof parsed !== 'object' || parsed === null)) {
    throw Errors.strictModeViolation();
  }

  if (
    maxDepth !== undefined &&
    maxDepth < Infinity &&
    reviver !== undefined &&
    typeof parsed === 'object' &&
    parsed !== null
  ) {
    checkJsonDepth(parsed, maxDepth);
  }

  return parsed;
}

export interface JsonParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
  readonly deliver: (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;
}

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
    // ax-allow: web-spec
    throw new TypeError(
      `json(): invalid maxDepth ${String(maxDepth)}. Expected a non-negative number or Infinity.`
    );
  }

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.JSON);
  const types = Array.isArray(type) ? type : [type];

  const useSimpleCheck = types.length === 1 && types[0] === 'application/json';

  const needsBytes = rawBody || verify !== undefined;
  const parseBound = (str: string): unknown => parseAndCheckJson(str, reviver, strict, maxDepth);

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, parseBound);
    }

    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (verify) {
        await verify(ctx, toRawBody(buffer), 'utf-8');
      }
      if (rawBody) {
        ctx.rawBody = toRawBody(buffer);
      }
      if (buffer.length === 0) {
        return undefined;
      }
      return parseAndCheckJson(bufferToString(buffer), reviver, strict, maxDepth);
    });
  };

  const deliver = createDeliver(needsBytes, limitBytes, parseBound, read);

  const middleware = markSkipOnBodyless((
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

    if (lazy) {
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    return deliver(ctx, next);
  });

  const tagged = tagStageEffects(middleware, lazy ? StageEffects.NONE : StageEffects.READS_BODY);
  if (!needsBytes && !lazy && useSimpleCheck && reviver === undefined) {
    Object.defineProperty(tagged, JSON_FAST_STAGE_KEY, {
      value: {
        limitBytes,
        isMatch: isJsonContentType,
        parse: parseBound,
        mapError: (err: unknown) => mapBodyReadError(err, limitBytes),
        unsupportedEncoding: (raw: string) => Errors.unsupportedContentEncoding(raw.trim()),
      },
      enumerable: false,
      configurable: true,
    });
  }
  return { middleware: tagged, read, deliver };
}

export function json(options: JsonOptions = {}): Middleware {
  return createJsonParser(options).middleware;
}
