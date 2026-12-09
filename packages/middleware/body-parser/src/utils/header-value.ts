import { BodyParserError, Errors } from '../errors.js';
import type { BodyParserContext } from '../types.js';

export function readHeader(ctx: BodyParserContext, name: string): string | undefined {
  if (ctx.get) {
    return ctx.get(name);
  }
  const value = ctx.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function getUnsupportedContentEncodingError(
  ctx: BodyParserContext
): BodyParserError | undefined {
  const raw = readHeader(ctx, 'content-encoding');
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '' || trimmed === 'identity') return undefined;
  return Errors.unsupportedContentEncoding(raw.trim());
}
