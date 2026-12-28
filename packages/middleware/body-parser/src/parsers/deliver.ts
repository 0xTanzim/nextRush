import type { BodyParserContext } from '../types.js';
import { readBodyTextMapped } from './reader.js';

export type BodyDeliver = (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;

export function createDeliver(
  needsBytes: boolean,
  limit: number,
  parseBound: (text: string) => unknown,
  read: (ctx: BodyParserContext) => Promise<unknown>
): BodyDeliver {
  if (!needsBytes) {
    return async (ctx, next) => {
      ctx.body = await readBodyTextMapped(ctx, limit, parseBound);
      if (next !== undefined) return next();
    };
  }

  return async (ctx, next) => {
    ctx.body = await read(ctx);
    if (next !== undefined) return next();
  };
}
